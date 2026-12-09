// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Inter-branch transfer service (Wave 5 — REST-GAP-W5).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §10.3 (multi-branch) + §15 (inventory transfers):
//   createTransfer(tenantId, data) — moves stock between two branches of the
//                                    same tenant. Source branch loses stock,
//                                    destination branch gains stock. Stock is
//                                    adjusted via inventory-service.adjustStock
//                                    with reason="transfer_out" (source) and
//                                    "transfer_in" (destination). The transfer
//                                    record is logged to CrmCommunicationLog
//                                    with subject="inventory_transfer" so the
//                                    audit trail + listTransfers query work
//                                    without a schema migration.
//   listTransfers(tenantId, filter) — list transfer records (filtered by
//                                      fromBranchId / toBranchId / date range).
//   getTransfer(tenantId, transferId) — single transfer detail.
//
// Each "transfer record" is a CrmCommunicationLog row:
//   {
//     channel: "system",
//     direction: "outbound",
//     subject: "inventory_transfer:<transferId>",
//     message: JSON-stringified {transferId, fromBranchId, toBranchId, items,
//                                notes, createdAt, createdBy},
//     agentId: "transfer_service",
//     status: "sent"
//   }
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { adjustStock } from "./inventory-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export interface TransferItemInput {
  inventoryId: string // source inventory row id
  quantity: number
  notes?: string
}

export interface TransferItemRecord {
  inventoryId: string
  name: string
  quantity: number
  unitOfMeasure: string
  destinationInventoryId: string | null // null if a new row was created
  notes?: string | null
}

export interface CreateTransferInput {
  fromBranchId: string
  toBranchId: string
  items: TransferItemInput[]
  notes?: string
  createdBy?: string | null
}

export interface TransferRecord {
  id: string
  tenantId: string
  fromBranchId: string
  toBranchId: string
  items: TransferItemRecord[]
  notes: string | null
  createdBy: string | null
  createdAt: Date
}

export interface ListTransfersFilter {
  fromBranchId?: string
  toBranchId?: string
  dateFrom?: Date
  dateTo?: Date
  limit?: number
  offset?: number
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

// ─── createTransfer ──────────────────────────────────────────────────────────
/** Move stock from `fromBranchId` to `toBranchId`. For each item:
 *
 *  1. Look up the source inventory row (must exist on the source branch).
 *  2. Look up the destination inventory row by name (same tenantId + branchId
 *     + name). If the destination branch doesn't have an inventory row for
 *     this item yet, we CREATE one (same category, unitOfMeasure, unitCost
 *     from the source — currentStock starts at 0, then the transfer_in
 *     adjustment brings it to the transferred quantity).
 *  3. adjustStock(tenantId, source.id, -qty, "transfer_out", {branchId:
 *     fromBranchId, notes: transferRef}).
 *  4. adjustStock(tenantId, destination.id, +qty, "transfer_in", {branchId:
 *     toBranchId, notes: transferRef}).
 *  5. Log the transfer as a CrmCommunicationLog row with
 *     subject="inventory_transfer:<transferId>".
 *
 *  Atomicity: we run the adjustments sequentially. If a later step fails
 *  (very rare), earlier ones won't roll back — but each adjustment is logged
 *  via the inventory row's currentStock + (if applicable) wastage log, so
 *  the audit trail can be reconstructed manually. A future iteration can wrap
 *  in a $transaction once Prisma supports interactive transactions on SQLite
 *  with our wrapping (the current db wrapper is fine with $transaction but
 *  adjustStock is not yet transaction-aware — keeping the simple sequential
 *  flow for Wave 5 scope).
 *
 *  Validation:
 *    - fromBranchId !== toBranchId (can't transfer to the same branch).
 *    - At least one item with quantity > 0.
 *    - Each source inventory row exists + belongs to fromBranchId. */
export async function createTransfer(
  tenantId: string,
  data: CreateTransferInput,
): Promise<ServiceResult<TransferRecord>> {
  if (!data.fromBranchId || !data.toBranchId) {
    return { success: false, error: "fromBranchId and toBranchId are required" }
  }
  if (data.fromBranchId === data.toBranchId) {
    return {
      success: false,
      error: "Cannot transfer to the same branch — fromBranchId must differ from toBranchId",
    }
  }
  if (!data.items || data.items.length === 0) {
    return { success: false, error: "Transfer must include at least one item" }
  }
  for (const it of data.items) {
    if (!it.inventoryId || typeof it.quantity !== "number" || it.quantity <= 0) {
      return {
        success: false,
        error: `Invalid item: inventoryId=${it.inventoryId} quantity=${it.quantity}`,
      }
    }
  }

  // Verify both branches exist for this tenant.
  const [fromBranch, toBranch] = await Promise.all([
    db.restBranch.findFirst({
      where: { id: data.fromBranchId, tenantId, isActive: true },
      select: { id: true, name: true },
    }),
    db.restBranch.findFirst({
      where: { id: data.toBranchId, tenantId, isActive: true },
      select: { id: true, name: true },
    }),
  ])
  if (!fromBranch) {
    return { success: false, error: `fromBranch ${data.fromBranchId} not found for tenant` }
  }
  if (!toBranch) {
    return { success: false, error: `toBranch ${data.toBranchId} not found for tenant` }
  }

  // Transfer reference — used in the notes + CrmCommunicationLog subject.
  const transferRef = `TRF-${Date.now()}-${Math.floor(Math.random() * 10000)}`
  const transferLogId = `${transferRef}`

  const itemRecords: TransferItemRecord[] = []

  for (const it of data.items) {
    // Look up the source inventory row (must exist on fromBranchId).
    const source = await db.restInventory.findFirst({
      where: { id: it.inventoryId, tenantId, branchId: data.fromBranchId },
      select: {
        id: true,
        name: true,
        category: true,
        unitOfMeasure: true,
        unitCost: true,
        branchId: true,
        currentStock: true,
      },
    })
    if (!source) {
      return {
        success: false,
        error: `Inventory item ${it.inventoryId} not found on branch ${data.fromBranchId} (tenant ${tenantId})`,
      }
    }
    if (Number(source.currentStock) < Number(it.quantity)) {
      return {
        success: false,
        error: `Insufficient stock on branch ${fromBranch.name} for ${source.name}: have ${source.currentStock} ${source.unitOfMeasure}, need ${it.quantity}`,
      }
    }

    // Look up (or create) the destination inventory row by name.
    let destination = await db.restInventory.findFirst({
      where: { tenantId, branchId: data.toBranchId, name: source.name },
      select: {
        id: true,
        name: true,
        unitOfMeasure: true,
        currentStock: true,
      },
    })
    let destinationCreated = false
    if (!destination) {
      // Create a new inventory row on the destination branch, mirroring the
      // source's category/unitOfMeasure/unitCost. currentStock starts at 0;
      // the transfer_in adjustment below brings it to the transferred qty.
      destination = await db.restInventory.create({
        data: {
          tenantId,
          branchId: data.toBranchId,
          name: source.name,
          category: source.category,
          unitOfMeasure: source.unitOfMeasure,
          currentStock: 0,
          reorderPoint: 5,
          reorderQty: 10,
          unitCost: Number(source.unitCost) || 0,
        },
      })
      destinationCreated = true
    }

    // Adjust source (transfer_out — does NOT log to wastage per
    // inventory-service contract; "transfer_out" is not a wastage reason).
    await adjustStock(tenantId, source.id, -Number(it.quantity), "transfer_out", {
      branchId: data.fromBranchId,
      notes: `Transfer ${transferRef} → branch ${toBranch.name}`,
    })

    // Adjust destination (transfer_in — positive delta).
    await adjustStock(tenantId, destination.id, +Number(it.quantity), "transfer_in", {
      branchId: data.toBranchId,
      notes: `Transfer ${transferRef} ← branch ${fromBranch.name}`,
    })

    itemRecords.push({
      inventoryId: source.id,
      name: source.name,
      quantity: round2(Number(it.quantity)),
      unitOfMeasure: source.unitOfMeasure,
      destinationInventoryId: destinationCreated ? destination.id : destination.id,
      notes: it.notes || null,
    })
  }

  // ── Log the transfer as a CrmCommunicationLog row ──────────────────────
  // The transfer record is reconstructed from the CrmCommunicationLog row's
  // message JSON by listTransfers + getTransfer.
  const transferPayload = {
    transferId: transferLogId,
    fromBranchId: data.fromBranchId,
    fromBranchName: fromBranch.name,
    toBranchId: data.toBranchId,
    toBranchName: toBranch.name,
    items: itemRecords,
    notes: data.notes || null,
    createdBy: data.createdBy || null,
    createdAt: new Date().toISOString(),
  }
  await db.crmCommunicationLog.create({
    data: {
      tenantId,
      channel: "system",
      direction: "outbound",
      subject: `inventory_transfer:${transferLogId}`,
      message: JSON.stringify(transferPayload),
      templateUsed: "inter_branch_transfer",
      status: "sent",
      agentId: "transfer_service",
    },
  })

  return {
    success: true,
    data: {
      id: transferLogId,
      tenantId,
      fromBranchId: data.fromBranchId,
      toBranchId: data.toBranchId,
      items: itemRecords,
      notes: data.notes || null,
      createdBy: data.createdBy || null,
      createdAt: new Date(),
    },
  }
}

// ─── listTransfers ───────────────────────────────────────────────────────────
/** List transfer records for the tenant, optionally filtered by fromBranchId,
 *  toBranchId, or date range. Newest first.
 *
 *  Implementation: queries CrmCommunicationLog with subject starting with
 *  "inventory_transfer:". Each row's `message` field contains the JSON payload
 *  (created by createTransfer) — we parse it to reconstruct the TransferRecord.
 *
 *  Branch filters are applied in-memory after parsing the JSON (the
 *  CrmCommunicationLog row doesn't have a fromBranchId column — it's encoded
 *  inside the message JSON). */
export async function listTransfers(
  tenantId: string,
  filter: ListTransfersFilter = {},
): Promise<ServiceResult<{ transfers: TransferRecord[]; total: number }>> {
  const where: any = {
    tenantId,
    subject: { startsWith: "inventory_transfer:" },
    agentId: "transfer_service",
  }
  if (filter.dateFrom || filter.dateTo) {
    where.createdAt = {} as any
    if (filter.dateFrom) (where.createdAt as any).gte = filter.dateFrom
    if (filter.dateTo) (where.createdAt as any).lte = filter.dateTo
  }

  const limit = Math.max(1, Math.min(filter.limit ?? 50, 200))
  const offset = Math.max(0, filter.offset ?? 0)

  const logs = await db.crmCommunicationLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    skip: offset,
  })

  let transfers: TransferRecord[] = logs.map((log) => {
    const payload = safeParseJson<any>(log.message, {})
    return {
      id: payload.transferId || log.subject?.split(":")[1] || log.id,
      tenantId,
      fromBranchId: payload.fromBranchId,
      toBranchId: payload.toBranchId,
      items: Array.isArray(payload.items) ? payload.items : [],
      notes: payload.notes ?? null,
      createdBy: payload.createdBy ?? null,
      createdAt: log.createdAt,
    } as TransferRecord
  })

  // Apply branch filters in-memory (no DB column for fromBranchId/toBranchId).
  if (filter.fromBranchId) {
    transfers = transfers.filter((t) => t.fromBranchId === filter.fromBranchId)
  }
  if (filter.toBranchId) {
    transfers = transfers.filter((t) => t.toBranchId === filter.toBranchId)
  }

  return { success: true, data: { transfers, total: transfers.length } }
}

// ─── getTransfer ─────────────────────────────────────────────────────────────
/** Get a single transfer record by its transferId (the suffix after
 *  "inventory_transfer:" in the CrmCommunicationLog subject). */
export async function getTransfer(
  tenantId: string,
  transferId: string,
): Promise<ServiceResult<TransferRecord>> {
  const log = await db.crmCommunicationLog.findFirst({
    where: {
      tenantId,
      subject: `inventory_transfer:${transferId}`,
      agentId: "transfer_service",
    },
  })
  if (!log) {
    return { success: false, error: `Transfer ${transferId} not found` }
  }
  const payload = safeParseJson<any>(log.message, {})
  return {
    success: true,
    data: {
      id: payload.transferId || transferId,
      tenantId,
      fromBranchId: payload.fromBranchId,
      toBranchId: payload.toBranchId,
      items: Array.isArray(payload.items) ? payload.items : [],
      notes: payload.notes ?? null,
      createdBy: payload.createdBy ?? null,
      createdAt: log.createdAt,
    },
  }
}
