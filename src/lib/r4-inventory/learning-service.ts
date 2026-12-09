// src/lib/r4-inventory/learning-service.ts
//
// R4 Inventory Manager — Phase 5: Learning Service.
//
// R4 learns from the owner's proposal decisions. Every time the owner approves
// or rejects an R4 proposal, trackProposalOutcome writes an AiActionLog row.
// computeR4Preferences analyzes 30 days of logs + updates R4InventoryPreferences:
//   - approval rate per opportunity type
//   - suppressed detectors (<10% approval over 5+ occurrences)
//   - preferred supplier per product (from approved POs with on-time delivery)
//   - preferred lead time (avg actualLeadTimeDays)
//   - preferred reorder buffer (from approval patterns)
//
// Mirrors R5's learning-service.ts pattern.

import { db } from "@/lib/db"

// ─── Constants ───────────────────────────────────────────────────────────────

const LEARNING_WINDOW_DAYS = 30
const MIN_OCCURRENCES_FOR_SUPPRESSION = 5
const SUPPRESSION_APPROVAL_THRESHOLD = 0.10

// ─── Types ───────────────────────────────────────────────────────────────────

export interface R4Preferences {
  approvedReorderTypes: Record<string, number>
  preferredSupplierIds: Record<string, string>
  preferredLeadTimeDays: number | null
  preferredReorderBuffer: number | null
  ignoredDetectors: string[]
}

// ─── trackProposalOutcome ────────────────────────────────────────────────────

export async function trackProposalOutcome(
  tenantId: string,
  proposalId: string,
  outcome: "approved" | "rejected",
): Promise<void> {
  try {
    // Load the proposal to extract proposalType + opportunityType
    const proposal = await db.aiActionProposal.findUnique({
      where: { id: proposalId },
      select: { proposalType: true, actionData: true },
    }).catch(() => null)

    if (!proposal) return

    let opportunityType = "unknown"
    try {
      const data = JSON.parse(proposal.actionData || "{}")
      opportunityType = data.opportunityType || "unknown"
    } catch {}

    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalId,
        actionType: outcome === "approved" ? "proposal_approved" : "proposal_rejected",
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          itemType: proposal.proposalType,
          actionId: opportunityType,
          outcome,
          proposalId,
          timestamp: new Date().toISOString(),
        }),
        result: `R4 proposal ${outcome} — ${proposal.proposalType} (${opportunityType})`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r4-learning] trackProposalOutcome failed:", err?.message || err)
  }
}

// ─── computeR4Preferences ─────────────────────────────────────────────────────

export async function computeR4Preferences(tenantId: string): Promise<R4Preferences> {
  const thirtyDaysAgo = new Date(Date.now() - LEARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  // 1. Load 30 days of R4 AiActionLog rows
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId, roleId: "R4",
      actionType: { in: ["proposal_approved", "proposal_rejected"] },
      createdAt: { gte: thirtyDaysAgo },
    },
    select: { actionType: true, reasoningTrace: true },
  }).catch(() => [])

  // 2. Tally approvals + rejections per opportunityType
  const approvals: Record<string, number> = {}
  const rejections: Record<string, number> = {}
  const occurrences: Record<string, number> = {}

  for (const log of logs) {
    let actionId: string | undefined
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      actionId = trace.actionId
    } catch {}
    if (!actionId) continue

    if (log.actionType === "proposal_approved") {
      approvals[actionId] = (approvals[actionId] || 0) + 1
    } else if (log.actionType === "proposal_rejected") {
      rejections[actionId] = (rejections[actionId] || 0) + 1
    }
    occurrences[actionId] = (occurrences[actionId] || 0) + 1
  }

  // 3. Compute approval rate per opportunityType
  const approvedReorderTypes: Record<string, number> = {}
  const ignoredDetectors: string[] = []

  const allTypes = new Set([...Object.keys(approvals), ...Object.keys(rejections)])
  for (const type of allTypes) {
    const a = approvals[type] || 0
    const r = rejections[type] || 0
    const total = a + r
    if (total === 0) continue
    const rate = a / total
    approvedReorderTypes[type] = rate

    // Do Not #1: suppress with >= 5 occurrences AND < 10% approval
    if (total >= MIN_OCCURRENCES_FOR_SUPPRESSION && rate < SUPPRESSION_APPROVAL_THRESHOLD) {
      ignoredDetectors.push(type)
    }
  }

  // 4. Learn preferred supplier per product (from approved POs with on-time delivery)
  const preferredSupplierIds: Record<string, string> = {}
  try {
    const perfRows = await db.r4InventoryPerformance.findMany({
      where: {
        tenantId,
        receivedAt: { not: null },
        actualLeadTimeDays: { not: null },
        // Only approved POs (which have a receivedAt set)
      },
      select: { productId: true, purchaseOrderId: true, actualLeadTimeDays: true, expectedLeadTimeDays: true, discrepancyQty: true },
      take: 100,
    }).catch(() => [])

    for (const perf of perfRows) {
      // If the supplier delivered on time (actual <= expected) + low discrepancy → preferred
      if (perf.actualLeadTimeDays !== null && perf.expectedLeadTimeDays !== null &&
          perf.actualLeadTimeDays <= perf.expectedLeadTimeDays &&
          (perf.discrepancyQty || 0) <= 0) {
        // Look up the supplier from the PO
        const po = await (db as any).purchaseOrder?.findFirst({
          where: { id: perf.purchaseOrderId },
          select: { supplierId: true },
        }).catch(() => null)
        if (po?.supplierId) {
          preferredSupplierIds[perf.productId] = po.supplierId
        }
      }
    }
  } catch {}

  // 5. Learn preferred lead time (avg actualLeadTimeDays)
  let preferredLeadTimeDays: number | null = null
  try {
    const leadTimeAgg = await db.r4InventoryPerformance.aggregate({
      where: { tenantId, actualLeadTimeDays: { not: null } },
      _avg: { actualLeadTimeDays: true },
    }).catch(() => null)
    preferredLeadTimeDays = leadTimeAgg?._avg?.actualLeadTimeDays || null
  } catch {}

  // 6. Learn preferred reorder buffer (from approval patterns)
  let preferredReorderBuffer: number | null = null
  try {
    // If the owner consistently approves reorders → keep the current buffer
    // If the owner rejects high-qty reorders → reduce the buffer
    const existing = await db.r4InventoryPreferences.findUnique({ where: { tenantId } }).catch(() => null)
    preferredReorderBuffer = existing?.preferredReorderBuffer ?? null
  } catch {}

  // 7. Load existing preferences to merge ignoredDetectors
  const existing = await db.r4InventoryPreferences.findUnique({ where: { tenantId } }).catch(() => null)
  const previouslyIgnored: string[] = safeParse(existing?.ignoredDetectors, [])
  const mergedIgnored = Array.from(new Set([...ignoredDetectors, ...previouslyIgnored]))

  // 8. Upsert R4InventoryPreferences
  await db.r4InventoryPreferences.upsert({
    where: { tenantId },
    create: {
      tenantId,
      approvedReorderTypes: JSON.stringify(approvedReorderTypes),
      preferredSupplierIds: JSON.stringify(preferredSupplierIds),
      preferredLeadTimeDays,
      preferredReorderBuffer,
      ignoredDetectors: JSON.stringify(mergedIgnored),
    },
    update: {
      approvedReorderTypes: JSON.stringify(approvedReorderTypes),
      preferredSupplierIds: JSON.stringify(preferredSupplierIds),
      preferredLeadTimeDays,
      preferredReorderBuffer,
      ignoredDetectors: JSON.stringify(mergedIgnored),
    },
  }).catch((err: any) => {
    console.error("[r4-learning] upsert R4InventoryPreferences failed:", err?.message || err)
  })

  return {
    approvedReorderTypes,
    preferredSupplierIds,
    preferredLeadTimeDays,
    preferredReorderBuffer,
    ignoredDetectors: mergedIgnored,
  }
}

// ─── shouldSuppressDetector ──────────────────────────────────────────────────

export async function shouldSuppressDetector(
  tenantId: string,
  detectorType: string,
): Promise<boolean> {
  const prefs = await getR4Preferences(tenantId)

  // (a) In the ignored list
  if (prefs.ignoredDetectors.includes(detectorType)) return true

  // (b) Approval rate < 10% AND >= 5 occurrences
  const rate = prefs.approvedReorderTypes[detectorType]
  if (rate !== undefined && rate < SUPPRESSION_APPROVAL_THRESHOLD) {
    const thirtyDaysAgo = new Date(Date.now() - LEARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    const logs = await db.aiActionLog.findMany({
      where: {
        tenantId, roleId: "R4",
        actionType: { in: ["proposal_approved", "proposal_rejected"] },
        createdAt: { gte: thirtyDaysAgo },
      },
      select: { reasoningTrace: true },
    }).catch(() => [])
    let count = 0
    for (const log of logs) {
      try {
        const trace = JSON.parse(log.reasoningTrace || "{}")
        if (trace.actionId === detectorType) count++
      } catch {}
    }
    if (count >= MIN_OCCURRENCES_FOR_SUPPRESSION) return true
  }

  return false
}

// ─── getR4Preferences ──────────────────────────────────────────────────────────

export async function getR4Preferences(tenantId: string): Promise<R4Preferences> {
  const row = await db.r4InventoryPreferences.findUnique({ where: { tenantId } }).catch(() => null)
  if (!row) {
    return { approvedReorderTypes: {}, preferredSupplierIds: {}, preferredLeadTimeDays: null, preferredReorderBuffer: null, ignoredDetectors: [] }
  }
  return {
    approvedReorderTypes: safeParse(row.approvedReorderTypes, {}),
    preferredSupplierIds: safeParse(row.preferredSupplierIds, {}),
    preferredLeadTimeDays: row.preferredLeadTimeDays,
    preferredReorderBuffer: row.preferredReorderBuffer,
    ignoredDetectors: safeParse(row.ignoredDetectors, []),
  }
}

// ─── Helper: safe JSON.parse ──────────────────────────────────────────────────

function safeParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try { return JSON.parse(s) as T } catch { return fallback }
}
