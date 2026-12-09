// src/lib/r4-inventory/reorder-proposal-generator.ts
//
// R4 Inventory Manager — Phase 1B: Reorder Proposal Generator.
//
// Richer than the Phase 1A generic generateProposal — includes supplier
// selection + cost calculation + lead-time-aware suggested qty refinement.
// Uses the Phase 1B supplier-selector + the Phase 1A proposal-generator
// (for the LLM title/description generation + the AiActionProposal creation).
//
// Called from:
//   - The daily tick cron, for low_stock + stock_out_imminent + recall_alert
//     opportunities (the 3 that create reorders — the other 3 are handled
//     by Phase 4's slow-stock/expiry/overstock handlers).
//   - The Phase 2 event-subscription handlers (when R7 emits stock.critical
//     or festival.upcoming).

import { db } from "@/lib/db"
import { simpleChat } from "@/lib/ai"
import type { R4Opportunity } from "./opportunity-detector"
import type { R4InventoryContext } from "./inventory-context-builder"
import { selectBestSupplier, type SupplierSelection } from "./supplier-selector"

// ─── generateReorderProposal ─────────────────────────────────────────────────

export async function generateReorderProposal(
  tenantId: string,
  opportunity: R4Opportunity,
  ctx: R4InventoryContext,
): Promise<string | null> {
  // 1. Supplier selection
  const supplier = await selectBestSupplier(
    tenantId,
    opportunity.actionData.productId,
    opportunity.actionData.productType,
    opportunity.actionData.suggestedQty || 0,
    ctx,
  )

  // 2. Suggested reorder qty refinement (Phase 1B uses the actual supplier lead time)
  let suggestedQty = opportunity.actionData.suggestedQty || 0
  const baselineVelocity = ctx.salesVelocity.find(
    (v) => v.productId === opportunity.actionData.productId,
  )?.unitsPerDay || 0
  let leadTimeDays = supplier?.leadTimeDays || 7

  if (opportunity.type === "low_stock" || opportunity.type === "stock_out_imminent") {
    // suggestedQty = max(baseline_velocity × leadTimeDays × 1.2 - currentStock, reorderLevel × 2)
    const computed = Math.ceil(baselineVelocity * leadTimeDays * 1.2 - opportunity.actionData.currentStock)
    suggestedQty = Math.max(computed, opportunity.actionData.suggestedQty || 0)
    if (suggestedQty <= 0) suggestedQty = 1 // at least 1 unit
  }

  // P0 gap fix: Vertical-specific reorder refinement (PRD §3.5, §13 Do-Not #5)
  // Pharmacy: DPCO ceiling price check + FEFO batch reduction + cold-chain note
  // Electronics: conservative qty (no extra safety stock) + warranty/BIS notes
  let verticalNotes = ""
  if (opportunity.actionData.productType === "med_drug") {
    try {
      const { refinePharmacyReorderQty } = await import("./pharmacy-extensions")
      const refineResult = await refinePharmacyReorderQty(tenantId, opportunity.actionData.productId, suggestedQty, leadTimeDays)
      if (refineResult.skipReorder) {
        // DPCO not profitable — skip this reorder entirely
        return null
      }
      suggestedQty = refineResult.adjustedQty
      if (refineResult.coldChainNote) {
        verticalNotes = refineResult.coldChainNote
      }
    } catch (err: any) {
      console.warn("[r4-reorder-gen] pharmacy refinement failed:", err?.message || err)
    }
  } else if (opportunity.actionData.productType === "elec_product") {
    try {
      const { refineElectronicsReorderQty } = await import("./electronics-extensions")
      const refineResult = await refineElectronicsReorderQty(
        tenantId, opportunity.actionData.productId, suggestedQty,
        opportunity.actionData.currentStock || 0,
        // Get the reorderLevel from the stockLevels in ctx
        ctx.stockLevels.find((s) => s.productId === opportunity.actionData.productId)?.reorderLevel || 5,
      )
      suggestedQty = refineResult.adjustedQty
      if (refineResult.notes) {
        verticalNotes = refineResult.notes
      }
    } catch (err: any) {
      console.warn("[r4-reorder-gen] electronics refinement failed:", err?.message || err)
    }
  }

  // 3. Estimated cost
  const unitCost = supplier?.unitCost || opportunity.actionData.unitCost || 0
  const estimatedCost = suggestedQty * unitCost

  // 4. Estimated value (stock-out avoided): baseline_velocity × leadTimeDays × unitPrice × 0.7
  const estimatedValue = baselineVelocity * leadTimeDays * (opportunity.actionData.unitPrice || 0) * 0.7

  // 5. Dedup: check existing AiActionProposal rows with same productId + same
  //    opportunityType + within the supplier lead time (not just 24h — closed-loop fix).
  const dedupWindowMs = Math.max(leadTimeDays, 1) * 24 * 60 * 60 * 1000
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId,
      roleId: "R4",
      proposalType: opportunity.actionType,
      createdAt: { gte: new Date(Date.now() - dedupWindowMs) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const existingData = JSON.parse(existing.actionData || "{}")
      if (existingData.opportunityType === opportunity.type &&
          existingData.productId === opportunity.actionData.productId) {
        return null // Duplicate — skip
      }
    } catch {}
  }

  // 6. Load tenant + owner's preferred language
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, businessType: true },
  }).catch(() => null)
  const businessName = tenant?.name || "your business"

  let language = "en"
  let languageSuffix = ""
  try {
    const { getBriefingLanguage, getR7LanguageSuffix } = await import("../r7-assistant/multilingual")
    language = await getBriefingLanguage(tenantId)
    languageSuffix = getR7LanguageSuffix(language)
  } catch {}

  // 7. Use the LLM to generate a human-readable title + description
  let title = opportunity.title
  let description = opportunity.description
  try {
    const systemPrompt = `You are an inventory manager at an Indian small business (${businessName}). Write a clear, actionable reorder proposal title + description for the business owner. ${languageSuffix}

Rules:
- Title: ≤80 characters, start with "Reorder:" or "Urgent Reorder:"
- Description: ≤300 characters, include the product name + suggested qty + supplier name + the business rationale
- Use ₹ for amounts
- Be direct + concise — the owner is busy`

    const userPrompt = `Opportunity: ${opportunity.type}
Product: ${opportunity.actionData.productName}
Current stock: ${opportunity.actionData.currentStock}
Suggested quantity: ${suggestedQty}
Supplier: ${supplier?.supplierName || "N/A"}
Lead time: ${leadTimeDays} days
Estimated cost: ₹${Math.round(estimatedCost)}
${supplier?.warning ? `Warning: ${supplier.warning}\n` : ""}Estimated value: ₹${Math.round(estimatedValue)}

Write a proposal title + description. Format: TITLE|DESCRIPTION`

    const response = await simpleChat(systemPrompt, userPrompt)
    const parts = response.split("|")
    if (parts.length >= 2) {
      title = parts[0].trim().slice(0, 80)
      description = parts[1].trim().slice(0, 300)
    }
  } catch (err: any) {
    console.warn("[r4-reorder-gen] LLM title/description failed:", err?.message || err)
  }

  // 8. Create the proposal with enriched actionData
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R4",
      proposalType: opportunity.actionType,
      title,
      description,
      actionData: JSON.stringify({
        source: "r4_inventory",
        opportunityType: opportunity.type,
        productId: opportunity.actionData.productId,
        productType: opportunity.actionData.productType,
        productName: opportunity.actionData.productName,
        currentStock: opportunity.actionData.currentStock,
        suggestedQty,
        supplierId: supplier?.supplierId || null,
        supplierName: supplier?.supplierName || null,
        leadTimeDays,
        unitCost,
        estimatedCost,
        estimatedValue,
        baselineVelocity,
        lastSoldAt: opportunity.actionData.lastSoldAt || null,
        daysToOut: opportunity.actionData.daysToOut || null,
        warning: supplier?.warning || null,
        verticalNotes: verticalNotes || undefined, // cold-chain note (pharmacy) or warranty/BIS notes (electronics)
        ...opportunity.actionData, // preserve any other fields (category, branchId, etc.)
      }),
      status: "pending",
      autonomyTier: 2, // approval_gated
      priority: opportunity.severity === "high" ? "high" : "medium",
      estimatedReach: opportunity.estimatedReach,
      estimatedValuePaise: Math.round(estimatedValue * 100),
      estimatedCostPaise: Math.round(estimatedCost * 100),
    },
  })

  // 9. Publish review.draft_ready event (R7 includes in the next briefing)
  try {
    const { publishReviewDraftReady } = await import("./event-publishing")
    await publishReviewDraftReady(tenantId, proposal.id, opportunity.actionType, title)
  } catch {}

  return proposal.id
}
