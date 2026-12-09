// src/lib/r4-inventory/pharmacy-extensions.ts
//
// R4 Inventory Manager — Phase 3: Pharmacy Extensions.
//
// FEFO batch picking, DPCO ceiling price check, cold-chain shipping
// instructions, near-expiry discount proposals, + pharmacy reorder refinement.

import { db } from "@/lib/db"

// ─── 1.1 FEFO Batch Picking ──────────────────────────────────────────────────

export async function getFefoBatch(tenantId: string, drugId: string): Promise<any | null> {
  try {
    const batch = await (db as any).medBatch?.findFirst({
      where: { tenantId, drugId, currentStock: { gt: 0 } },
      orderBy: { expiryDate: "asc" },
      select: { id: true, batchNumber: true, expiryDate: true, quantityReceived: true, currentStock: true, supplierId: true },
    })
    return batch || null
  } catch {
    return null
  }
}

// ─── 1.2 DPCO Ceiling Price Check ────────────────────────────────────────────

export async function isDPCOReorderProfitable(
  tenantId: string,
  drugId: string,
  suggestedQty: number,
  unitCost: number,
): Promise<{ profitable: boolean; reason: string }> {
  try {
    const drug = await db.medDrug.findUnique({
      where: { id: drugId },
      select: { dpcoScheduled: true, ceilingPrice: true, name: true },
    })
    if (!drug) return { profitable: true, reason: "Drug not found — skipping DPCO check" }
    if (!drug.dpcoScheduled) return { profitable: true, reason: "Not DPCO-scheduled" }
    if (drug.ceilingPrice && unitCost > drug.ceilingPrice) {
      return {
        profitable: false,
        reason: `Unit cost (₹${unitCost.toFixed(2)}) > DPCO ceiling price (₹${drug.ceilingPrice.toFixed(2)}) — negative margin for ${drug.name}`,
      }
    }
    return { profitable: true, reason: "Within DPCO ceiling" }
  } catch {
    return { profitable: true, reason: "DPCO check failed — allowing reorder" }
  }
}

// ─── 1.3 Cold-Chain Shipping Instructions ────────────────────────────────────

export async function getColdChainShippingNote(drugId: string): Promise<string | null> {
  try {
    const drug = await db.medDrug.findUnique({
      where: { id: drugId },
      select: { scheduleC: true, name: true },
    })
    if (!drug) return null
    if (drug.scheduleC) {
      return `⚠️ Cold-chain item (${drug.name}) — maintain 2-8°C during transport. Use insulated packaging + ice packs.`
    }
    return null
  } catch {
    return null
  }
}

// ─── 1.4 Near-Expiry Discount Proposal ────────────────────────────────────────

export async function generateNearExpiryDiscountProposal(
  tenantId: string,
  batchId: string,
): Promise<string | null> {
  try {
    const batch = await (db as any).medBatch?.findUnique({
      where: { id: batchId },
      select: { id: true, batchNumber: true, expiryDate: true, currentStock: true, drugId: true, tenantId: true },
    })
    if (!batch || batch.tenantId !== tenantId) return null

    const now = new Date()
    const expiryDate = new Date(batch.expiryDate)
    const daysToExpiry = Math.ceil((expiryDate.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    if (daysToExpiry > 30) return null // not near expiry

    // Discount: 5% for 30-15d, 15% for 15-7d, 30% for ≤7d
    let discount = 5
    if (daysToExpiry <= 7) discount = 30
    else if (daysToExpiry <= 15) discount = 15

    const drug = await db.medDrug.findUnique({
      where: { id: batch.drugId },
      select: { name: true },
    })

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4",
        proposalType: "expiry_clearance",
        title: `Expiry Clearance: ${drug?.name || "Drug"} (batch ${batch.batchNumber}) — ${discount}% off`,
        description: `Batch ${batch.batchNumber} of ${drug?.name || "drug"} expires in ${daysToExpiry} days. ${batch.currentStock} units in stock. Propose a ${discount}% discount clearance to sell before expiry.`,
        actionData: JSON.stringify({
          source: "r4_inventory",
          opportunityType: "expiry_clearance",
          productId: batch.drugId,
          productType: "med_drug",
          productName: drug?.name || "Drug",
          batchId: batch.id,
          batchNumber: batch.batchNumber,
          discount,
          expiryDate: expiryDate.toISOString(),
          daysToExpiry,
          currentQty: batch.currentStock,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: daysToExpiry <= 7 ? "high" : "medium",
      },
    })

    // Publish review.draft_ready (R7 includes in the briefing)
    try {
      const { publishReviewDraftReady } = await import("./event-publishing")
      await publishReviewDraftReady(tenantId, proposal.id, "expiry_clearance", `Expiry Clearance: ${drug?.name || "Drug"} (${discount}% off)`)
    } catch {}

    return proposal.id
  } catch (err: any) {
    console.error("[r4-pharmacy] generateNearExpiryDiscountProposal failed:", err?.message || err)
    return null
  }
}

// ─── 1.5 Pharmacy Reorder Refinement ──────────────────────────────────────────
//
// Called by generateReorderProposal (reorder-proposal-generator.ts) for
// medical_store to check DPCO profitability + reduce suggestedQty by
// soonest-expiring batch quantity.

export async function refinePharmacyReorderQty(
  tenantId: string,
  drugId: string,
  suggestedQty: number,
  leadTimeDays: number,
): Promise<{ skipReorder: boolean; adjustedQty: number; reason?: string; coldChainNote?: string | null }> {
  // Check DPCO
  const unitCost = await getMedDrugUnitCost(tenantId, drugId)
  const dpco = await isDPCOReorderProfitable(tenantId, drugId, suggestedQty, unitCost)
  if (!dpco.profitable) {
    // Log the skip
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: "reorder_skipped_dpco",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ drugId, reason: dpco.reason, suggestedQty, unitCost }),
        result: `Reorder skipped (DPCO): ${dpco.reason}`,
        duration: 0,
      },
    }).catch(() => {})
    return { skipReorder: true, adjustedQty: 0, reason: dpco.reason }
  }

  // Check for soonest-expiring batch that will expire before the PO arrives
  let adjustedQty = suggestedQty
  const fefoBatch = await getFefoBatch(tenantId, drugId)
  if (fefoBatch?.expiryDate) {
    const expiryDate = new Date(fefoBatch.expiryDate)
    const daysToExpiry = Math.ceil((expiryDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
    if (daysToExpiry <= leadTimeDays) {
      // The batch will expire before the PO arrives — reduce suggestedQty by the batch's current stock
      const batchStock = fefoBatch.currentStock || 0
      adjustedQty = Math.max(adjustedQty - batchStock, 0)
    }
  }

  // Check cold-chain
  const coldChainNote = await getColdChainShippingNote(drugId)

  return { skipReorder: false, adjustedQty, coldChainNote }
}

async function getMedDrugUnitCost(tenantId: string, drugId: string): Promise<number> {
  try {
    const drug = await db.medDrug.findUnique({
      where: { id: drugId },
      select: { ptr: true, mrp: true, price: true },
    })
    return drug?.ptr || drug?.mrp || drug?.price || 0
  } catch {
    return 0
  }
}
