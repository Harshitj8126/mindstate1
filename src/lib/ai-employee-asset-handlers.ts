// ai-employee-asset-handlers.ts — Phase C: 4 new responsive handlers subscribed
// to the 3 new event types. Each handler drafts an AiActionProposal
// (status="pending_approval") for the owner + sends a push notification.
//
// Handlers:
//   1. handleInquirySpike — asset.inquiry_spike → draft ASSET promo for similar consumers
//   2. handleLowStockPromo — stock.critical → draft promo for substitute products
//   3. handleCustomerWinBack — asset.winback_candidate → draft WhatsApp win-back message
//   4. handleCrossBusinessCoPromo — R4 daily tick → detect audience overlap + draft co-promo
//
// Used by: ai-employee-responsive.ts (initializeResponsiveSubscriptions)
//          ai-employee-event-bus.ts (event subscriptions)

import { db } from "./db"
import { createChatWithRetry } from "./ai"
import type { AgentEvent } from "./ai-employee-event-bus"

// ─── Handler 1: handleInquirySpike ───────────────────────────────────────────
// Triggered by asset.inquiry_spike event.
// Drafts an ASSET promotion targeting consumers similar to those who inquired.

export async function handleInquirySpike(event: AgentEvent): Promise<void> {
  const { tenantId, listingId, productName, category, inquiryCount, distinctConsumers } = event.data
  if (!tenantId) return

  try {
    // Look up the inquiring consumers' profiles
    const inquiringConsumerIds = await db.assetInquiry.findMany({
      where: { tenantId, listingId, consumerId: { not: null } },
      select: { consumerId: true },
      distinct: ["consumerId"],
      take: 10,
    })
    const consumerIds = inquiringConsumerIds.map((i) => i.consumerId).filter(Boolean) as string[]
    const consumers = consumerIds.length > 0
      ? await db.assetConsumer.findMany({ where: { id: { in: consumerIds } }, select: { id: true, city: true, preferredCategories: true } })
      : []

    // Build a targeted audience based on the inquiring consumers' city + category
    const cities = consumers.map((c) => c.city).filter(Boolean)
    const mostCommonCity = cities.length > 0
      ? cities.sort((a, b) => cities.filter((c) => c === b).length - cities.filter((c) => c === a).length)[0]
      : null

    // Draft the promo
    const draftedPromo = {
      objective: "listing_spotlight",
      audienceType: "targeted",
      audienceCriteria: JSON.stringify({
        city: mostCommonCity,
        categories: [category || "electronics"],
        excludeFollowers: false,
        recencyDays: 90,
      }),
      title: `🔥 ${productName} — High Demand!`,
      body: `${inquiryCount} people inquired about ${productName} in the last 24 hours. Don't miss out — check it out now!`,
      ctaType: "view_offer",
      ctaUrl: `/storefront?listing=${listingId}`,
    }

    // Estimate cost (mock: 100 consumers × ₹1.50 + ₹50 platform fee = ₹200)
    const estimatedReach = 100
    const estimatedCostPaise = 100 * 150 + 5000

    // Check wallet balance
    const wallet = await db.assetPromotionWallet.findUnique({ where: { tenantId } })
    const walletBalancePaise = wallet?.balancePaise || 0
    const needsTopup = walletBalancePaise < estimatedCostPaise

    // Create the AiActionProposal
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4_marketing_manager",
        proposalType: "campaign",
        title: `Inquiry spike: ${productName} (${inquiryCount} inquiries, ${distinctConsumers} consumers)`,
        description: `${inquiryCount} inquiries from ${distinctConsumers} different consumers in 24h for ${productName}. Drafted an ASSET promo targeting similar consumers in ${mostCommonCity || "your city"}.`,
        actionData: JSON.stringify({ draftedPromo, estimatedReach, estimatedCostPaise }),
        status: "pending",
        autonomyTier: 2, // approval-gated
        behaviorMode: "responsive",
        priority: "high",
        reasoningTrace: JSON.stringify({
          dataUsed: `Inquiry spike: ${inquiryCount} inquiries, ${distinctConsumers} distinct consumers, product: ${productName}, city: ${mostCommonCity || "unknown"}`,
          decision: "Draft ASSET promo targeting consumers in same city + category",
          rationale: "High inquiry volume signals strong demand — capitalize with a targeted promo before competitors",
        }),
        proactiveActionType: "inquiry_spike_promo",
        targetConsumerIds: JSON.stringify([]),
        draftedPromoJson: JSON.stringify(draftedPromo),
        estimatedCostPaise,
        estimatedReach,
        estimatedConversionPct: 0.05, // 5% estimated conversion
      },
    })

    // Send a push notification to the owner
    try {
      const { sendPushNotification, logNotification } = await import("./push-service")
      await sendPushNotification(tenantId, {
        title: "📈 Inquiry Spike Detected!",
        body: `${inquiryCount} inquiries for ${productName} in 24h — R4 drafted a promo for ₹${(estimatedCostPaise / 100).toFixed(0)} targeting ~${estimatedReach} consumers. Approve?`,
        tag: "inquiry_spike",
        url: "/dashboard",
      })
      await logNotification(tenantId, "inquiry_spike", "Inquiry Spike Detected!", `${inquiryCount} inquiries for ${productName} — promo drafted. Approve?`, undefined, "/dashboard")
    } catch (pushErr) {
      console.warn("[handleInquirySpike] Push notification failed (non-critical):", pushErr)
    }

    // If wallet needs topup, add a note to the proposal description
    if (needsTopup) {
      await db.aiActionProposal.update({
        where: { id: proposal.id },
        data: {
          description: `${proposal.description} ⚠️ Wallet balance (₹${(walletBalancePaise / 100).toFixed(0)}) is below the estimated cost (₹${(estimatedCostPaise / 100).toFixed(0)}). Topup required before sending.`,
        },
      })
    }

    console.log(`[handleInquirySpike] Proposal ${proposal.id} created for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[handleInquirySpike] Failed:", err?.message || err)
  }
}

// ─── Handler 2: handleLowStockPromo ────────────────────────────────────────
// Triggered by stock.critical event (existing) — extends it to draft a promo
// for SUBSTITUTE products.

export async function handleLowStockPromo(event: AgentEvent): Promise<void> {
  const { tenantId, productId } = event.data
  if (!tenantId || !productId) return

  try {
    // Look up the low-stock product
    const product = await db.inventoryItem.findFirst({
      where: { id: productId, tenantId },
      select: { id: true, name: true, category: true, quantityInStock: true, lowStockThreshold: true, unitPrice: true },
    })
    if (!product) return

    // Find substitute products in the same category (in stock)
    const substitutes = await db.inventoryItem.findMany({
      where: { tenantId, category: product.category, isActive: true, quantityInStock: { gt: 5 } },
      select: { id: true, name: true, unitPrice: true, quantityInStock: true },
      take: 3,
    })
    if (substitutes.length === 0) return // no substitutes available

    // Draft an ASSET promo for the top substitute
    const substitute = substitutes[0]
    const draftedPromo = {
      objective: "offer",
      audienceType: "followers",
      audienceCriteria: JSON.stringify({}),
      title: `${substitute.name} — Great Alternative!`,
      body: `${product.name} is out of stock, but ${substitute.name} is available at ₹${substitute.unitPrice}! Same category, same quality. Order now!`,
      ctaType: "order_whatsapp",
      ctaUrl: `/storefront?listing=${substitute.id}`,
    }

    const estimatedReach = 50
    const estimatedCostPaise = 0 // free for followers

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R5_operations_manager",
        proposalType: "campaign",
        title: `Low stock: ${product.name} → promote substitute ${substitute.name}`,
        description: `${product.name} is at ${product.quantityInStock} units (reorder level: ${product.lowStockThreshold}). Drafted a promo for substitute ${substitute.name} (₹${substitute.unitPrice}, ${substitute.quantityInStock} in stock).`,
        actionData: JSON.stringify({ draftedPromo, substitute, originalProduct: { id: product.id, name: product.name } }),
        status: "pending",
        autonomyTier: 2,
        behaviorMode: "responsive",
        priority: "high",
        reasoningTrace: JSON.stringify({
          dataUsed: `Stock: ${product.name} at ${product.quantityInStock}/${product.lowStockThreshold}. Substitutes found: ${substitutes.length}. Top substitute: ${substitute.name} (${substitute.quantityInStock} in stock).`,
          decision: "Draft promo for substitute product",
          rationale: "Customer demand for the category continues — redirect to available substitute to avoid lost sales",
        }),
        proactiveActionType: "low_stock_substitute_promo",
        draftedPromoJson: JSON.stringify(draftedPromo),
        estimatedCostPaise,
        estimatedReach,
        estimatedConversionPct: 0.08, // 8% for substitute promos (high intent)
      },
    })

    // Push notification
    try {
      const { sendPushNotification, logNotification } = await import("./push-service")
      await sendPushNotification(tenantId, {
        title: "⚠️ Low Stock Alert",
        body: `${product.name} is at ${product.quantityInStock} units. I drafted a promo for ${substitute.name} as a substitute. Approve?`,
        tag: "low_stock",
        url: "/dashboard",
      })
      await logNotification(tenantId, "low_stock", "Low Stock Alert", `${product.name} low — substitute promo drafted`, undefined, "/dashboard")
    } catch (pushErr) {
      console.warn("[handleLowStockPromo] Push notification failed (non-critical):", pushErr)
    }

    console.log(`[handleLowStockPromo] Proposal ${proposal.id} created for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[handleLowStockPromo] Failed:", err?.message || err)
  }
}

// ─── Handler 3: handleCustomerWinBack ──────────────────────────────────────
// Triggered by asset.winback_candidate event.
// Drafts a personalized WhatsApp win-back message.

export async function handleCustomerWinBack(event: AgentEvent): Promise<void> {
  const { tenantId, customerPhone, customerName, tier, lifetimeValue, daysSinceLastPurchase } = event.data
  if (!tenantId || !customerPhone) return

  try {
    // Generate a personalized win-back message via LLM
    const discount = tier === "Platinum" ? "20%" : tier === "Gold" ? "15%" : "10%"
    const systemPrompt = `You are an outreach message drafter for an Indian small business. Draft a short WhatsApp win-back message. The message should:
- Greet by name
- Acknowledge they haven't visited in ${daysSinceLastPurchase} days
- Offer a personalized incentive: ${discount} off their next purchase
- Be warm + Indian-culturally appropriate (use Ji/Namaste naturally)
- Be under 200 characters
- End with "Reply YES to claim" + "Valid till Friday"
- Not use markdown`

    let draftMessage: string
    try {
      const completion = await createChatWithRetry({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Customer: ${customerName}, tier: ${tier}, LTV: ₹${lifetimeValue?.toFixed(0) || 0}, last purchase: ${daysSinceLastPurchase} days ago` },
        ],
        temperature: 0.7,
        max_tokens: 200,
        thinking: { type: "disabled" },
      })
      draftMessage = completion.choices?.[0]?.message?.content?.trim() ||
        `Hi ${customerName}, we miss you! Here's ${discount} off your next visit. Reply YES to claim. Valid till Friday. 🙏`
    } catch {
      draftMessage = `Hi ${customerName}, we miss you! Here's ${discount} off your next visit. Reply YES to claim. Valid till Friday. 🙏`
    }

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R2_sales_associate",
        proposalType: "followup",
        title: `Win-back: ${customerName} (${tier}, ₹${lifetimeValue?.toFixed(0) || 0} LTV) — ${daysSinceLastPurchase} days dormant`,
        description: `${customerName} (tier: ${tier}, LTV: ₹${lifetimeValue?.toFixed(0) || 0}) hasn't purchased in ${daysSinceLastPurchase} days. Drafted a WhatsApp win-back message offering ${discount} off.`,
        actionData: JSON.stringify({ customerPhone, draftMessage, discount }),
        status: "pending",
        autonomyTier: 2,
        behaviorMode: "predictive",
        priority: "medium",
        reasoningTrace: JSON.stringify({
          dataUsed: `Customer: ${customerName}, phone: ${customerPhone}, tier: ${tier}, LTV: ₹${lifetimeValue?.toFixed(0) || 0}, days since last purchase: ${daysSinceLastPurchase}`,
          decision: "Draft WhatsApp win-back message with personalized discount",
          rationale: `${tier} tier customer with high LTV is at churn risk — proactive win-back maximizes retention ROI`,
        }),
        proactiveActionType: "customer_winback",
        targetConsumerIds: JSON.stringify([]),
        draftedMessageText: draftMessage,
        estimatedCostPaise: 0, // WhatsApp message cost (free in dev)
        estimatedReach: 1,
        estimatedConversionPct: 0.15, // 15% for personalized win-back
      },
    })

    // Push notification
    try {
      const { sendPushNotification, logNotification } = await import("./push-service")
      await sendPushNotification(tenantId, {
        title: `👋 Win-back: ${customerName}`,
        body: `${tier} customer (₹${lifetimeValue?.toFixed(0) || 0} LTV) hasn't bought in ${daysSinceLastPurchase} days. I drafted a WhatsApp message. Approve?`,
        tag: "winback",
        url: "/dashboard",
      })
      await logNotification(tenantId, "winback", `Win-back: ${customerName}`, `${tier} customer dormant for ${daysSinceLastPurchase} days — WhatsApp drafted`, undefined, "/dashboard")
    } catch (pushErr) {
      console.warn("[handleCustomerWinBack] Push notification failed (non-critical):", pushErr)
    }

    console.log(`[handleCustomerWinBack] Proposal ${proposal.id} created for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[handleCustomerWinBack] Failed:", err?.message || err)
  }
}

// ─── Handler 4: handleCrossBusinessCoPromo ──────────────────────────────────
// NOT triggered by an event — called directly from R4's daily tick.
// Scans for complementary audience overlap between this tenant + others.
// If 2+ tenants have >= 30% audience overlap, suggests a co-promo.

export async function handleCrossBusinessCoPromo(tenantId: string): Promise<void> {
  try {
    // Find consumers who follow this tenant
    const myFollowers = await db.assetConsumerFollow.findMany({
      where: { tenantId },
      select: { consumerId: true },
      take: 500,
    })
    if (myFollowers.length < 3) return // not enough followers for overlap analysis

    const myFollowerIds = new Set(myFollowers.map((f) => f.consumerId))

    // Find other tenants with published storefronts
    const otherTenants = await db.tenant.findMany({
      where: { id: { not: tenantId }, status: "active", profileComplete: true },
      select: { id: true, name: true, businessType: true, city: true },
      take: 200, // increased from 50 to 200 for better coverage
    })

    // Batch-fetch storefronts for other tenants
    const otherTenantIds = otherTenants.map((t) => t.id)
    const storefronts = otherTenantIds.length > 0
      ? await db.assetStorefront.findMany({ where: { tenantId: { in: otherTenantIds }, isPublished: true }, select: { tenantId: true } })
      : []
    const publishedTenantIds = new Set(storefronts.map((s) => s.tenantId))
    const publishedTenants = otherTenants.filter((t) => publishedTenantIds.has(t.id))
    console.log(`[handleCrossBusinessCoPromo] Found ${publishedTenants.length} published tenants to check for overlap`)

    // For each other tenant, compute audience overlap
    let bestMatch: { tenantId: string; name: string; businessType: string; overlapPct: number; sharedCount: number } | null = null
    for (const other of publishedTenants) { // check ALL published tenants (not just first 20)
      const otherFollowers = await db.assetConsumerFollow.findMany({
        where: { tenantId: other.id },
        select: { consumerId: true },
        take: 500,
      })
      if (otherFollowers.length < 3) continue

      const otherFollowerIds = new Set(otherFollowers.map((f) => f.consumerId))
      const sharedCount = [...myFollowerIds].filter((id) => otherFollowerIds.has(id)).length
      const unionSize = new Set([...myFollowerIds, ...otherFollowerIds]).size
      const overlapPct = unionSize > 0 ? (sharedCount / unionSize) * 100 : 0

      // Threshold: >= 30% overlap
      if (overlapPct >= 30 && (!bestMatch || overlapPct > bestMatch.overlapPct)) {
        bestMatch = { tenantId: other.id, name: other.name, businessType: other.businessType, overlapPct, sharedCount }
      }
    }

    if (!bestMatch) return // no co-promo opportunity found

    // Draft a co-promo
    const draftedPromo = {
      objective: "offer",
      audienceType: "followers",
      audienceCriteria: JSON.stringify({}),
      title: `🤝 Joint Offer with ${bestMatch.name}!`,
      body: `Get a special discount when you shop at both ${bestMatch.name} and us! Exclusive for our shared customers.`,
      ctaType: "visit_storefront",
      ctaUrl: `/storefront`,
    }

    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R4_marketing_manager",
        proposalType: "campaign",
        title: `Co-promo with ${bestMatch.name} (${bestMatch.overlapPct.toFixed(0)}% audience overlap)`,
        description: `${bestMatch.overlapPct.toFixed(0)}% of your customers also follow ${bestMatch.name} (${bestMatch.businessType}). Drafted a joint promo offering a cross-store discount. Note: ${bestMatch.name} will also need to approve.`,
        actionData: JSON.stringify({ draftedPromo, partnerTenant: bestMatch }),
        status: "pending",
        autonomyTier: 2,
        behaviorMode: "predictive",
        priority: "medium",
        reasoningTrace: JSON.stringify({
          dataUsed: `Audience overlap: ${bestMatch.overlapPct.toFixed(0)}% (${bestMatch.sharedCount} shared followers) with ${bestMatch.name}`,
          decision: "Draft co-promo with cross-store discount",
          rationale: "High audience overlap means both businesses serve the same customers — a joint offer increases basket size for both",
        }),
        proactiveActionType: "cross_business_copromo",
        draftedPromoJson: JSON.stringify(draftedPromo),
        estimatedCostPaise: 0, // free for followers
        estimatedReach: bestMatch.sharedCount,
        estimatedConversionPct: 0.12, // 12% for co-promos
      },
    })

    // Push notification
    try {
      const { sendPushNotification, logNotification } = await import("./push-service")
      await sendPushNotification(tenantId, {
        title: "🤝 Cross-business co-promo opportunity",
        body: `${bestMatch.overlapPct.toFixed(0)}% of your customers also follow ${bestMatch.name}. I drafted a joint promo. Approve? (${bestMatch.name} will also need to approve.)`,
        tag: "copromo",
        url: "/dashboard",
      })
      await logNotification(tenantId, "copromo", "Co-promo opportunity", `${bestMatch.overlapPct.toFixed(0)}% overlap with ${bestMatch.name} — joint promo drafted`, undefined, "/dashboard")
    } catch (pushErr) {
      console.warn("[handleCrossBusinessCoPromo] Push notification failed (non-critical):", pushErr)
    }

    console.log(`[handleCrossBusinessCoPromo] Proposal ${proposal.id} created for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[handleCrossBusinessCoPromo] Failed:", err?.message || err)
  }
}
