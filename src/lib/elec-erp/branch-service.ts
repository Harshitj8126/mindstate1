// branch-service.ts — Multi-branch CRUD + stock transfer for electronics chains.
//
// Electronics ERP Phase 1.
//
// An electronics retailer can have multiple branches (main store, branch
// stores, godown/warehouse). Each branch has its own address, state (for
// GST intra/inter-state routing), GSTIN, and contact person.
//
// Stock transfers move serials from one branch to another. Phase 1 uses a
// simple StockMovement log of type=ADJUSTMENT (no formal StockTransfer model
// — Phase 2 will add a dedicated transfer model with reconcile states).

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BranchInput {
  branchCode: string
  name: string
  branchType?: string // "main" | "branch" | "warehouse" | "godown"
  address?: string | null
  state?: string | null
  gstin?: string | null
  contactPerson?: string | null
  contactPhone?: string | null
}

export interface TransferStockInput {
  fromBranchId: string
  toBranchId: string
  productId: string
  serialIds: string[]
  notes?: string
  createdBy?: string
}

// ─── createBranch ───────────────────────────────────────────────────────────────

export async function createBranch(tenantId: string, input: BranchInput) {
  // Validate branchCode uniqueness per tenant.
  const existing = await db.elecBranch.findUnique({
    where: { tenantId_branchCode: { tenantId, branchCode: input.branchCode } },
    select: { id: true },
  })
  if (existing) {
    throw new Error(`branchCode "${input.branchCode}" already exists for this tenant`)
  }

  return db.elecBranch.create({
    data: {
      tenantId,
      branchCode: input.branchCode,
      name: input.name,
      branchType: input.branchType || "main",
      address: input.address ?? null,
      state: input.state ?? null,
      gstin: input.gstin ?? null,
      contactPerson: input.contactPerson ?? null,
      contactPhone: input.contactPhone ?? null,
      isActive: true,
    },
  })
}

// ─── getBranches ────────────────────────────────────────────────────────────────

export async function getBranches(tenantId: string, branchType?: string) {
  const where: any = { tenantId, isActive: true }
  if (branchType) where.branchType = branchType
  return db.elecBranch.findMany({
    where,
    orderBy: { branchCode: "asc" },
    select: {
      id: true, branchCode: true, name: true, branchType: true,
      address: true, state: true, gstin: true,
      contactPerson: true, contactPhone: true, isActive: true,
    },
  })
}

// ─── updateBranch ──────────────────────────────────────────────────────────────

export async function updateBranch(
  tenantId: string,
  branchId: string,
  patch: Partial<BranchInput> & { isActive?: boolean },
) {
  // Validate branchCode uniqueness if changing.
  if (patch.branchCode) {
    const existing = await db.elecBranch.findUnique({
      where: { tenantId_branchCode: { tenantId, branchCode: patch.branchCode } },
      select: { id: true },
    })
    if (existing && existing.id !== branchId) {
      throw new Error(`branchCode "${patch.branchCode}" already exists for this tenant`)
    }
  }

  const branch = await db.elecBranch.findFirst({
    where: { id: branchId, tenantId },
    select: { id: true },
  })
  if (!branch) throw new Error(`Branch ${branchId} not found`)

  return db.elecBranch.update({
    where: { id: branchId },
    data: {
      ...(patch.branchCode ? { branchCode: patch.branchCode } : {}),
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.branchType ? { branchType: patch.branchType } : {}),
      ...(patch.address !== undefined ? { address: patch.address } : {}),
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.gstin !== undefined ? { gstin: patch.gstin } : {}),
      ...(patch.contactPerson !== undefined ? { contactPerson: patch.contactPerson } : {}),
      ...(patch.contactPhone !== undefined ? { contactPhone: patch.contactPhone } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
    },
  })
}

// ─── deactivateBranch ──────────────────────────────────────────────────────────

export async function deactivateBranch(
  tenantId: string,
  branchId: string,
): Promise<{ deactivated: boolean; reason?: string; openInvoices?: number; inStockSerials?: number }> {
  const branch = await db.elecBranch.findFirst({
    where: { id: branchId, tenantId },
    select: { id: true, branchCode: true, isActive: true },
  })
  if (!branch) throw new Error(`Branch ${branchId} not found`)

  // Check for unreconciled stock (in-stock serials at this branch via sale.branchId
  // nullability + ElecProduct tracking). Phase 1: count open invoices on this branch.
  const openInvoices = await db.universalInvoice.count({
    where: {
      tenantId,
      branchId,
      status: { in: ["sent", "viewed", "partial"] },
    },
  })

  if (openInvoices > 0) {
    return {
      deactivated: false,
      openInvoices,
      reason: `Cannot deactivate branch "${branch.branchCode}" — has ${openInvoices} open invoice(s)`,
    }
  }

  await db.elecBranch.update({
    where: { id: branchId },
    data: { isActive: false },
  })

  return { deactivated: true }
}

// ─── transferStock ─────────────────────────────────────────────────────────────

export async function transferStock(tenantId: string, input: TransferStockInput) {
  if (input.fromBranchId === input.toBranchId) {
    throw new Error("fromBranchId and toBranchId must differ")
  }
  if (input.serialIds.length === 0) {
    throw new Error("At least one serial must be transferred")
  }

  const [fromBranch, toBranch, product] = await Promise.all([
    db.elecBranch.findFirst({
      where: { id: input.fromBranchId, tenantId, isActive: true },
      select: { id: true, branchCode: true, name: true },
    }),
    db.elecBranch.findFirst({
      where: { id: input.toBranchId, tenantId, isActive: true },
      select: { id: true, branchCode: true, name: true },
    }),
    db.elecProduct.findFirst({
      where: { id: input.productId, tenantId },
      select: { id: true, name: true, stockQuantity: true },
    }),
  ])
  if (!fromBranch) throw new Error(`From-branch ${input.fromBranchId} not found or inactive`)
  if (!toBranch) throw new Error(`To-branch ${input.toBranchId} not found or inactive`)
  if (!product) throw new Error(`Product ${input.productId} not found`)

  // Validate every serial belongs to the fromBranch product + is in_stock.
  const serials = await db.elecSerial.findMany({
    where: {
      tenantId,
      id: { in: input.serialIds },
      productId: input.productId,
      status: "in_stock",
    },
    select: { id: true, serialNumber: true },
  })
  if (serials.length !== input.serialIds.length) {
    const found = new Set(serials.map((s) => s.id))
    const missing = input.serialIds.filter((id) => !found.has(id))
    throw new Error(
      `Some serials not found / not in_stock / not for product ${input.productId}: ${missing.join(", ")}`,
    )
  }

  // Phase 1: stock transfer is a simple StockMovement log of type=ADJUSTMENT
  // + we update ElecSerial.receivedFrom = "BRANCH_TRANSFER:{fromBranch.code}->:{toBranch.code}".
  const transferRef = `BRANCH_TRANSFER:${fromBranch.branchCode}->${toBranch.branchCode}`
  const previousStock = product.stockQuantity
  const newStock = previousStock // product-level stock doesn't change (still same tenant)

  await db.$transaction(async (tx) => {
    // Update each serial's receivedFrom tag (identifies which branch it lives at).
    await tx.elecSerial.updateMany({
      where: { id: { in: input.serialIds } },
      data: {
        receivedFrom: transferRef,
      },
    })

    await tx.stockMovement.create({
      data: {
        tenantId,
        productId: input.productId,
        productName: product.name,
        type: "ADJUSTMENT",
        quantityChange: 0,
        previousStock,
        newStock,
        reason: `Branch transfer: ${serials.length} unit(s) ${fromBranch.branchCode} → ${toBranch.branchCode}${input.notes ? ` — ${input.notes}` : ""}`,
        referenceType: "ElecBranchTransfer",
        referenceId: `${fromBranch.id}:${toBranch.id}`,
        createdBy: input.createdBy ?? null,
      },
    })
  })

  return {
    transferred: serials.length,
    fromBranch: fromBranch,
    toBranch: toBranch,
    transferRef,
  }
}
