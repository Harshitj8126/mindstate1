// src/lib/r4-inventory/event-subscriptions.ts
//
// R4 Inventory Manager — Phase 2: Event Bus Subscriptions.
//
// Subscribes R4 to 5 event bus topics from other AI Employees:
//   1. stock.critical (from R7's detectStockOut) → R4 generates an urgent reorder proposal
//   2. stock.low (from R7's detectExpiryAlert) → R4 generates an expiry clearance proposal
//   3. campaign.proposed (from R7's detectFestivalOpportunity with opportunityType="festival") → R4 generates a festival prebuy PO
//   4. broadcast.sent (from R5's broadcast executor) → R4 predicts demand spike from response rate
//   5. demand.spike_predicted (from any source) → R4 generates a fast-mover reorder
//
// Phase 2 Do Not #4: Event payloads use product IDs, not phone numbers or names.
// Phase 2 Do Not #5: Don't subscribe to po.drafted (R4 PUBLISHES it — subscribing
// would create an infinite loop).
//
// All event handlers are idempotent (check for duplicate proposals within 24h).

import { db } from "@/lib/db"
import { eventBus, type AgentEvent } from "../ai-employee-event-bus"
import { FESTIVALS } from "../kirana-festivals"

let initialized = false

// ─── initializeR4EventSubscriptions ──────────────────────────────────────────

export function initializeR4EventSubscriptions(): void {
  if (initialized) {
    console.log("[r4-events] Already initialized — skipping duplicate subscription")
    return
  }
  initialized = true

  // 1. stock.critical (from R7's detectStockOut) → R4 generates an urgent reorder proposal
  eventBus.subscribe("stock.critical", async (event: AgentEvent) => {
    try {
      await handleStockCriticalEvent(event)
    } catch (err: any) {
      console.error("[r4-events] stock.critical handler failed:", err?.message || err)
    }
  })

  // 2. stock.low (from R7's detectExpiryAlert) → R4 generates an expiry clearance proposal
  eventBus.subscribe("stock.low", async (event: AgentEvent) => {
    try {
      await handleStockLowEvent(event)
    } catch (err: any) {
      console.error("[r4-events] stock.low handler failed:", err?.message || err)
    }
  })

  // 3. campaign.proposed (from R7's detectFestivalOpportunity with opportunityType="festival") → R4 generates festival prebuy
  eventBus.subscribe("campaign.proposed", async (event: AgentEvent) => {
    try {
      if (event.data?.opportunityType === "festival") {
        await handleFestivalPrebuyEvent(event)
      }
    } catch (err: any) {
      console.error("[r4-events] festival handler failed:", err?.message || err)
    }
  })

  // 4. broadcast.sent (from R5's broadcast executor) → R4 predicts demand spike
  eventBus.subscribe("broadcast.sent", async (event: AgentEvent) => {
    try {
      await handleBroadcastSentEvent(event)
    } catch (err: any) {
      console.error("[r4-events] broadcast.sent handler failed:", err?.message || err)
    }
  })

  // 5. demand.spike_predicted (from any source) → R4 generates a fast-mover reorder
  eventBus.subscribe("demand.spike_predicted", async (event: AgentEvent) => {
    try {
      await handleDemandSpikeEvent(event)
    } catch (err: any) {
      console.error("[r4-events] demand.spike_predicted handler failed:", err?.message || err)
    }
  })

  console.log("[r4-events] Subscribed to: stock.critical, stock.low, campaign.proposed (festival), broadcast.sent, demand.spike_predicted")
}

// ─── 1. handleStockCriticalEvent ─────────────────────────────────────────────
//
// R7's detectStockOut (every 15 min) emits stock.critical with:
//   { productId, productName, currentStock, daysToOut, suggestedQty }
// R4 generates an urgent reorder proposal with severity="high".

async function handleStockCriticalEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const productId = event.data?.productId
  const productName = event.data?.productName || "Unknown product"
  const currentStock = event.data?.currentStock || 0
  const daysToOut = event.data?.daysToOut

  if (!productId) return

  // Dedup: check for an existing R4 reorder proposal for this product within 24h
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId, roleId: "R4", proposalType: "reorder",
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.productId === productId) return // Duplicate — skip
    } catch {}
  }

  // Load the tenant's businessType + the product's productType
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true } })
  if (!tenant) return

  // Determine the productType from the businessType
  const productType = inferProductType(tenant.businessType)
  const suggestedQty = event.data?.suggestedQty || 50

  // Build the opportunity + call the reorder proposal generator
  const { generateReorderProposal } = await import("./reorder-proposal-generator")
  const { buildInventoryContext } = await import("./inventory-context-builder")
  const ctx = await buildInventoryContext(tenantId)

  const opportunity = {
    type: "low_stock" as const,
    severity: "high" as const,
    title: `Urgent Reorder (R7 stock.critical): ${productName}`,
    description: `R7 detected a critical stock-out for "${productName}" (current: ${currentStock}, days to out: ${daysToOut || "?"}). Reorder urgently to avoid stock-out.`,
    actionType: "reorder" as const,
    actionData: {
      productId,
      productType,
      productName,
      currentStock,
      suggestedQty,
      daysToOut,
    },
    estimatedReach: 1,
    estimatedRevenue: 0,
    estimatedCost: 0,
  }

  await generateReorderProposal(tenantId, opportunity, ctx)
  console.log(`[r4-events] stock.critical → reorder proposal created for ${productName}`)
}

// ─── 2. handleStockLowEvent ──────────────────────────────────────────────────
//
// R7's detectExpiryAlert (daily) emits stock.low with:
//   { productId, productName, daysToExpiry, quantity }
// Phase 2 placeholder: creates a slow_stock_discount proposal.
// Phase 4 will refactor to the proper expiry_clearance flow (delegate to R5).

async function handleStockLowEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const productId = event.data?.productId
  const productName = event.data?.productName || "Unknown product"
  const daysToExpiry = event.data?.daysToExpiry || 30
  const quantity = event.data?.quantity || 0

  if (!productId) return

  // Dedup: check for an existing R4 slow_stock_discount/expiry_clearance proposal within 24h
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId, roleId: "R4",
      proposalType: { in: ["slow_stock_discount", "expiry_clearance"] },
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.productId === productId) return // Duplicate — skip
    } catch {}
  }

  // Phase 2 placeholder: create a slow_stock_discount proposal
  const proposal = await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R4",
      proposalType: "slow_stock_discount",
      title: `Expiry Clearance: ${productName} — expires in ${daysToExpiry} days`,
      description: `R7 detected "${productName}" expiring in ${daysToExpiry} days (${quantity} units in stock). Phase 4 will implement the full expiry_clearance flow (delegate to R5 for the clearance broadcast).`,
      actionData: JSON.stringify({
        source: "r4_inventory",
        opportunityType: "slow_moving", // Phase 4 will change to "expiry_clearance"
        productId,
        productName,
        currentStock: quantity,
        daysToExpiry,
      }),
      status: "pending",
      autonomyTier: 2,
      priority: daysToExpiry <= 7 ? "high" : "medium",
    },
  })

  // Publish review.draft_ready (R7 includes in the next briefing)
  try {
    const { publishReviewDraftReady } = await import("./event-publishing")
    await publishReviewDraftReady(tenantId, proposal.id, "slow_stock_discount", `Expiry Clearance: ${productName}`)
  } catch {}

  console.log(`[r4-events] stock.low → expiry clearance proposal created for ${productName}`)
}

// ─── 3. handleFestivalPrebuyEvent ──────────────────────────────────────────────
//
// R7's detectFestivalOpportunity (daily) emits campaign.proposed with:
//   { opportunityType: "festival", festivalName, festivalDate, daysUntil, demandSignals, estimatedReach, estimatedRevenue }
// R4 finds products matching the festival's demand signals + generates reorder proposals.

async function handleFestivalPrebuyEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const festivalName = event.data?.festivalName
  const daysUntil = event.data?.daysUntil || 7
  const demandSignals: string[] = event.data?.demandSignals || []

  if (!festivalName) return

  // Find the festival in FESTIVALS to get the multiplier
  const festival = FESTIVALS.find((f) => f.name === festivalName)
  const multiplier = 3.0 // default festival multiplier (Phase 2 uses 3.0; Phase 5 may refine)

  // Load the tenant's businessType + stockLevels
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true } })
  if (!tenant) return

  const { getStockLevels } = await import("./vertical-dispatchers")
  const stockLevels = await getStockLevels(tenantId, tenant.businessType)

  // Find products whose category matches the festival's demand signals
  const matchingProducts = stockLevels.filter((item) => {
    if (!item.category) return false
    const categoryLower = item.category.toLowerCase()
    return demandSignals.some((signal) => {
      const signalLower = signal.toLowerCase()
      return categoryLower.includes(signalLower) || signalLower.includes(categoryLower)
    })
  })

  if (matchingProducts.length === 0) {
    console.log(`[r4-events] festival ${festivalName} → no matching products found`)
    return
  }

  // Generate a reorder proposal for each matching product (Phase 4 will group them into a single PO per supplier)
  const { generateReorderProposal } = await import("./reorder-proposal-generator")
  const { buildInventoryContext } = await import("./inventory-context-builder")
  const ctx = await buildInventoryContext(tenantId)

  for (const product of matchingProducts) {
    // Dedup: skip if a proposal already exists for this product within 7 days (festival prebuy window)
    const existing = await db.aiActionProposal.findFirst({
      where: {
        tenantId, roleId: "R4", proposalType: "reorder",
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true, actionData: true },
    }).catch(() => null)

    if (existing) {
      try {
        const data = JSON.parse(existing.actionData || "{}")
        if (data.productId === product.productId) continue // Duplicate — skip
      } catch {}
    }

    // Compute suggested qty: baseline_velocity × (daysUntil + 7) × multiplier - current_stock
    const baselineVelocity = ctx.salesVelocity.find((v) => v.productId === product.productId)?.unitsPerDay || 0
    const suggestedQty = Math.max(
      Math.ceil(baselineVelocity * (daysUntil + 7) * multiplier - product.quantity),
      product.reorderLevel,
    )

    const opportunity = {
      type: "festival_prebuy" as const,
      severity: "medium" as const,
      title: `Festival Prebuy (${festivalName}): ${product.productName}`,
      description: `Festival "${festivalName}" in ${daysUntil} days. "${product.productName}" matches the festival demand signals (${demandSignals.join(", ")}). Suggested prebuy qty: ${suggestedQty} units (baseline × ${(daysUntil + 7)}d × ${multiplier}× multiplier).`,
      actionType: "reorder" as const,
      actionData: {
        productId: product.productId,
        productType: product.productType,
        productName: product.productName,
        currentStock: product.quantity,
        suggestedQty,
        supplierId: product.supplierId,
        supplierName: product.supplierName,
      },
      estimatedReach: 1,
      estimatedRevenue: suggestedQty * (product.unitPrice || 0) * 0.5,
      estimatedCost: suggestedQty * (product.unitCost || 0),
    }

    await generateReorderProposal(tenantId, opportunity, ctx)
  }

  console.log(`[r4-events] festival ${festivalName} → ${matchingProducts.length} prebuy proposals created`)
}

// ─── 4. handleBroadcastSentEvent (Phase 3 — Full Implementation) ──────────────
//
// R5's broadcast executor (post-approval) emits broadcast.sent with:
//   { broadcastId, recipientCount, sentCount }
// R4 predicts demand spike from response rate + generates reorders for the
// broadcasted products.
//
// Phase 3 full implementation:
// 1. Load the broadcast + its recipients.
// 2. Compute response rate (replies / delivered).
// 3. If response rate > 10%:
//    a. Parse product names from the broadcast message (match against tenant's inventory).
//    b. For each mentioned product, compute predicted demand spike:
//       - baseline_velocity (from forecastDemand's 90-day baseline).
//       - spike_multiplier = 1 + (response_rate × 10) (capped at 5× — Do Not #4).
//       - predicted_demand_during_spike = baseline_velocity × 7 × spike_multiplier.
//    c. If current_stock < predicted_demand_during_spike → generate reorder proposal.
// 4. If response rate < 10% → log broadcast_low_response.

async function handleBroadcastSentEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const broadcastId = event.data?.broadcastId
  const recipientCount = event.data?.recipientCount || 0
  const sentCount = event.data?.sentCount || 0

  if (!broadcastId || sentCount === 0) return

  // 1. Load the broadcast
  const broadcast = await db.broadcast.findUnique({
    where: { id: broadcastId },
    select: { message: true, tenantId: true, name: true },
  }).catch(() => null)

  if (!broadcast || broadcast.tenantId !== tenantId) return

  // 2. Compute response rate (replies / delivered)
  const deliveredCount = await db.broadcastRecipient.count({
    where: { broadcastId, status: { in: ["delivered", "read"] } },
  }).catch(() => 0)

  // Check R5CampaignPerformance for reply count (more accurate)
  const perfRow = await db.r5CampaignPerformance.findFirst({
    where: { broadcastId },
    select: { replyCount: true, deliveredCount: true },
  }).catch(() => null)

  let replyCount = perfRow?.replyCount || 0
  if (replyCount === 0) {
    // Fallback: count Message rows from recipients within 7 days
    const recipients = await db.broadcastRecipient.findMany({
      where: { broadcastId },
      select: { phone: true },
    }).catch(() => [])
    const recipientPhones = recipients.map((r) => r.phone).filter(Boolean)
    if (recipientPhones.length > 0) {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      replyCount = await db.message.count({
        where: {
          conversation: { tenantId, customerPhone: { in: recipientPhones } },
          role: "user",
          createdAt: { gte: sevenDaysAgo },
        },
      }).catch(() => 0)
    }
  }

  const effectiveDelivered = perfRow?.deliveredCount || deliveredCount
  const responseRate = effectiveDelivered > 0 ? replyCount / effectiveDelivered : 0

  // 4. If response rate < 10% → log + return
  if (responseRate < 0.10) {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: "broadcast_low_response",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          broadcastId,
          responseRate: responseRate.toFixed(3),
          deliveredCount: effectiveDelivered,
          replyCount,
          timestamp: new Date().toISOString(),
        }),
        result: `Broadcast ${broadcast.name || broadcastId} response rate ${responseRate.toFixed(2)} < 10% — no demand spike predicted`,
        duration: 0,
      },
    }).catch(() => {})
    console.log(`[r4-events] broadcast.sent → response rate ${responseRate.toFixed(2)} < 10% — no demand spike prediction`)
    return
  }

  // 3a. Parse product names from the broadcast message
  // Load the tenant's stockLevels to match against
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true, name: true } })
  if (!tenant) return

  const { getStockLevels } = await import("./vertical-dispatchers")
  const stockLevels = await getStockLevels(tenantId, tenant.businessType)

  // Match product names mentioned in the broadcast message
  const broadcastMessage = (broadcast.message || "").toLowerCase()
  const mentionedProducts = stockLevels.filter((item) => {
    if (!item.productName) return false
    const nameLower = item.productName.toLowerCase()
    // Simple string matching: the broadcast message mentions the product name
    return broadcastMessage.includes(nameLower)
  })

  if (mentionedProducts.length === 0) {
    // No products matched — log + return
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R4",
        actionType: "broadcast_no_products_matched",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ broadcastId, responseRate: responseRate.toFixed(3) }),
        result: `Broadcast ${broadcast.name || broadcastId} had ${responseRate.toFixed(2)} response rate but no products matched the message`,
        duration: 0,
      },
    }).catch(() => {})
    return
  }

  // 3b. For each mentioned product, compute predicted demand spike
  // spike_multiplier = 1 + (response_rate × 10), capped at 5× (Do Not #4)
  const spikeMultiplier = Math.min(1 + (responseRate * 10), 5)

  const { generateReorderProposal } = await import("./reorder-proposal-generator")
  const { buildInventoryContext } = await import("./inventory-context-builder")
  const ctx = await buildInventoryContext(tenantId)

  for (const product of mentionedProducts) {
    // 3b-i. Compute predicted demand during the 7-day post-broadcast spike
    const baselineVelocity = ctx.salesVelocity.find((v) => v.productId === product.productId)?.unitsPerDay || 0
    const predictedDemandDuringSpike = baselineVelocity * 7 * spikeMultiplier

    // 3c. If current_stock < predicted_demand_during_spike → generate reorder
    if (product.quantity >= predictedDemandDuringSpike) continue // sufficient stock

    // Dedup: don't create duplicate demand_spike_reorder proposals within 7 days
    const existing = await db.aiActionProposal.findFirst({
      where: {
        tenantId, roleId: "R4", proposalType: "reorder",
        createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true, actionData: true },
    }).catch(() => null)

    if (existing) {
      try {
        const data = JSON.parse(existing.actionData || "{}")
        if (data.productId === product.productId && data.opportunityType === "demand_spike_reorder") continue
      } catch {}
    }

    const suggestedQty = Math.ceil(predictedDemandDuringSpike - product.quantity + (baselineVelocity * 0.2 * 7))

    const opportunity = {
      type: "demand_spike_reorder" as any,
      severity: "medium" as const,
      title: `Demand Spike Reorder (broadcast "${broadcast.name || broadcastId.slice(-8)}"): ${product.productName}`,
      description: `Broadcast "${broadcast.name || ""}" had ${responseRate.toFixed(2)} response rate (${replyCount} replies / ${effectiveDelivered} delivered). Predicted 7-day demand spike: ${predictedDemandDuringSpike.toFixed(0)} units (${spikeMultiplier.toFixed(1)}× baseline). Current stock: ${product.quantity}. Suggested reorder: ${suggestedQty} units.`,
      actionType: "reorder" as const,
      actionData: {
        productId: product.productId,
        productType: product.productType,
        productName: product.productName,
        currentStock: product.quantity,
        suggestedQty,
        supplierId: product.supplierId,
        supplierName: product.supplierName,
        unitCost: product.unitCost,
        unitPrice: product.unitPrice,
      },
      estimatedReach: 1,
      estimatedRevenue: suggestedQty * (product.unitPrice || 0) * 0.5,
      estimatedCost: suggestedQty * (product.unitCost || 0),
    }

    await generateReorderProposal(tenantId, opportunity, ctx)
  }

  // Log the demand spike prediction
  await db.aiActionLog.create({
    data: {
      tenantId,
      roleId: "R4",
      actionType: "broadcast_demand_spike_detected",
      behaviorMode: "predictive",
      authorityTier: "notify_only",
      reasoningTrace: JSON.stringify({
        broadcastId,
        responseRate: responseRate.toFixed(3),
        deliveredCount: effectiveDelivered,
        replyCount,
        spikeMultiplier: spikeMultiplier.toFixed(2),
        mentionedProducts: mentionedProducts.length,
        timestamp: new Date().toISOString(),
      }),
      result: `Broadcast "${broadcast.name || ""}" → demand spike predicted (${mentionedProducts.length} products, ${spikeMultiplier.toFixed(1)}× multiplier)`,
      duration: 0,
    },
  }).catch(() => {})

  console.log(`[r4-events] broadcast.sent → demand spike predicted for ${mentionedProducts.length} products (${spikeMultiplier.toFixed(1)}× multiplier)`)
}

// ─── 5. handleDemandSpikeEvent ────────────────────────────────────────────────

async function handleDemandSpikeEvent(event: AgentEvent): Promise<void> {
  const tenantId = event.tenantId
  const productId = event.data?.productId
  const productName = event.data?.productName || "Unknown product"

  if (!productId) return

  // Dedup: check for an existing R4 demand_spike_reorder proposal within 24h
  const existing = await db.aiActionProposal.findFirst({
    where: {
      tenantId, roleId: "R4", proposalType: "reorder",
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true, actionData: true },
  }).catch(() => null)

  if (existing) {
    try {
      const data = JSON.parse(existing.actionData || "{}")
      if (data.productId === productId) return // Duplicate — skip
    } catch {}
  }

  // Load the tenant + build context
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { businessType: true } })
  if (!tenant) return
  const productType = inferProductType(tenant.businessType)

  const { generateReorderProposal } = await import("./reorder-proposal-generator")
  const { buildInventoryContext } = await import("./inventory-context-builder")
  const ctx = await buildInventoryContext(tenantId)

  const opportunity = {
    type: "demand_spike_reorder" as any,
    severity: "high" as const,
    title: `Demand Spike Reorder: ${productName}`,
    description: `Demand spike detected for "${productName}". Reorder to cover the predicted spike.`,
    actionType: "reorder" as const,
    actionData: {
      productId,
      productType,
      productName,
      currentStock: 0,
      suggestedQty: 50,
    },
    estimatedReach: 1,
    estimatedRevenue: 0,
    estimatedCost: 0,
  }

  await generateReorderProposal(tenantId, opportunity, ctx)
  console.log(`[r4-events] demand.spike_predicted → reorder proposal created for ${productName}`)
}

// ─── Helper: infer productType from businessType ─────────────────────────────

function inferProductType(businessType: string): string {
  switch (businessType) {
    case "retail":
    case "services":
      return "inventory_item"
    case "restaurant":
      return "rest_inventory"
    case "salon":
      return "salon_product"
    case "medical_store":
      return "med_drug"
    case "electronics":
      return "elec_product"
    case "msme":
      return "msme_product"
    default:
      return "inventory_item"
  }
}

// ─── resetR4EventSubscriptions (test helper) ──────────────────────────────────

export function resetR4EventSubscriptions(): void {
  initialized = false
}
