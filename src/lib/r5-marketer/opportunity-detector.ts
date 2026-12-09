// src/lib/r5-marketer/opportunity-detector.ts
//
// R5 Marketer — Phase 1A: Opportunity Detector.
//
// 8 marketing opportunity detectors. Each takes the marketing context +
// returns an R5Opportunity (or null). detectAllOpportunities runs all 8,
// filters nulls, sorts by severity, returns max 5.

import type { R5MarketingContext } from "./marketing-context-builder"

export interface R5Opportunity {
  type: "festival" | "churn_winback" | "slow_stock" | "cross_sell" | "upsell" | "seasonal_trend" | "sentiment_decline" | "ab_test"
  severity: "high" | "medium" | "low"
  title: string
  description: string
  actionType: "broadcast" | "campaign" | "asset-promotion"
  actionData: any
  estimatedReach: number
  estimatedRevenue: number
  estimatedCost: number
}

const SEVERITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 }

// ─── 1. Festival opportunity ──────────────────────────────────────────────────

export function detectFestivalOpportunity(ctx: R5MarketingContext): R5Opportunity | null {
  if (!ctx.upcomingFestival) return null
  const f = ctx.upcomingFestival
  return {
    type: "festival",
    severity: "high",
    title: `Festival Campaign: ${f.name}`,
    description: `${f.name} (${f.nameHi}) is in ${f.daysUntil} days. Demand signals: ${f.demandSignals.join(", ")}. Historical sales multiplier: ${f.multiplier}×. Propose a festival broadcast with a special offer.`,
    actionType: "broadcast",
    actionData: {
      festivalName: f.name,
      festivalNameHi: f.nameHi,
      daysUntil: f.daysUntil,
      demandSignals: f.demandSignals,
      multiplier: f.multiplier,
      offerType: "percentage",
      offer: "20% off",
    },
    estimatedReach: Math.min(ctx.totalCustomers, 200),
    estimatedRevenue: ctx.last30DaysRevenue * 0.1 * f.multiplier,
    estimatedCost: Math.min(ctx.totalCustomers, 200) * 0.42,
  }
}

// ─── 2. Churn winback ──────────────────────────────────────────────────────

export function detectChurnWinback(ctx: R5MarketingContext): R5Opportunity | null {
  if (ctx.churnedCustomers < 5) return null
  return {
    type: "churn_winback",
    severity: "high",
    title: `Winback Campaign: ${ctx.churnedCustomers} churned customers`,
    description: `${ctx.churnedCustomers} customers haven't visited in 90+ days. Total LTV at risk: ₹${(ctx.avgLTV * ctx.churnedCustomers).toFixed(0)}. Propose a 30/60/90-day winback sequence.`,
    actionType: "campaign",
    actionData: {
      campaignType: "winback",
      audienceType: "segment",
      audienceFilter: { segment: "Churned" }, // P1-6 fix: match auto-segmentation's capitalized name
      targetCount: ctx.churnedCustomers,
    },
    estimatedReach: ctx.churnedCustomers,
    estimatedRevenue: ctx.avgLTV * ctx.churnedCustomers * 0.15,
    estimatedCost: ctx.churnedCustomers * 3 * 0.42, // 3-step sequence
  }
}

// ─── 3. Slow stock ────────────────────────────────────────────────────────

export function detectSlowStock(ctx: R5MarketingContext): R5Opportunity | null {
  if (ctx.slowMovingItems.length === 0) return null
  const items = ctx.slowMovingItems.slice(0, 5)
  return {
    type: "slow_stock",
    severity: "medium",
    title: `Clearance Broadcast: ${items.length} slow-moving items`,
    description: `${items.map((i) => `${i.name} (${i.stock} in stock, ${i.daysSinceLastSale}d since last sale)`).join(", ")}. Propose a clearance discount broadcast.`,
    actionType: "broadcast",
    actionData: {
      items: items.map((i) => ({ name: i.name, stock: i.stock, discount: 25 })),
      offerType: "percentage",
      offer: "25% off clearance",
    },
    estimatedReach: Math.min(ctx.totalCustomers, 100),
    estimatedRevenue: items.reduce((s, i) => s + i.stock * 50, 0), // rough estimate
    estimatedCost: Math.min(ctx.totalCustomers, 100) * 0.42,
  }
}

// ─── 4. Cross-sell ────────────────────────────────────────────────────────

export function detectCrossSell(ctx: R5MarketingContext): R5Opportunity | null {
  if (ctx.topProducts.length < 2) return null
  // Simple heuristic: if top product A buyers haven't bought top product B
  const productA = ctx.topProducts[0]
  const productB = ctx.topProducts[1]
  return {
    type: "cross_sell",
    severity: "medium",
    title: `Cross-Sell: ${productA.name} → ${productB.name}`,
    description: `Customers who bought "${productA.name}" might also like "${productB.name}". Propose a cross-sell broadcast to ${productA.name} buyers.`,
    actionType: "broadcast",
    actionData: {
      productA: productA.name,
      productB: productB.name,
      offerType: "percentage",
      offer: "10% off on first purchase of " + productB.name,
    },
    estimatedReach: Math.min(ctx.totalCustomers, 50),
    estimatedRevenue: productB.revenue * 0.1,
    estimatedCost: 50 * 0.42,
  }
}

// ─── 5. Upsell ────────────────────────────────────────────────────────────

export function detectUpsell(ctx: R5MarketingContext): R5Opportunity | null {
  if (ctx.vipCustomers < 5 || ctx.avgLTV < 5000) return null
  return {
    type: "upsell",
    severity: "medium",
    title: `Upsell: ${ctx.vipCustomers} VIP customers`,
    description: `${ctx.vipCustomers} VIP customers with avg LTV ₹${ctx.avgLTV.toFixed(0)}. Propose a premium upsell broadcast with an exclusive offer.`,
    actionType: "broadcast",
    actionData: {
      audienceType: "segment",
      audienceFilter: { segment: "VIP" }, // P1-6 fix: match auto-segmentation's capitalized name
      offerType: "flat",
      offer: "₹100 off on next purchase",
    },
    estimatedReach: ctx.vipCustomers,
    estimatedRevenue: ctx.vipCustomers * 500,
    estimatedCost: ctx.vipCustomers * 0.42,
  }
}

// ─── 6. Seasonal trend ───────────────────────────────────────────────────────

export function detectSeasonalTrend(ctx: R5MarketingContext): R5Opportunity | null {
  const month = new Date().getMonth()
  const seasons = {
    summer: [3, 4, 5], // Apr-Jun
    monsoon: [6, 7, 8], // Jul-Sep
    winter: [9, 10, 11, 0, 1], // Oct-Feb
  }
  let season = ""
  if (seasons.summer.includes(month)) season = "summer"
  else if (seasons.monsoon.includes(month)) season = "monsoon"
  else season = "winter"

  const seasonProducts: Record<string, string[]> = {
    summer: ["cold drinks", "ice cream", "fan", "AC service"],
    monsoon: ["umbrella", "raincoat", "waterproofing"],
    winter: ["heater", "warm clothes", "blanket"],
  }
  const products = seasonProducts[season] || []
  if (products.length === 0) return null

  return {
    type: "seasonal_trend",
    severity: "low",
    title: `Seasonal Promotion: ${season} essentials`,
    description: `${season.charAt(0).toUpperCase() + season.slice(1)} season is here. Demand for ${products.join(", ")} typically rises. Propose a seasonal promotion.`,
    actionType: "broadcast",
    actionData: {
      season,
      products,
      offerType: "percentage",
      offer: "15% off seasonal essentials",
    },
    estimatedReach: Math.min(ctx.totalCustomers, 150),
    estimatedRevenue: 2000,
    estimatedCost: 150 * 0.42,
  }
}

// ─── 7. Sentiment decline ────────────────────────────────────────────────────

export function detectSentimentDecline(ctx: R5MarketingContext): R5Opportunity | null {
  if (ctx.avgSentiment >= -0.2 && ctx.sentimentTrend !== "down") return null
  return {
    type: "sentiment_decline",
    severity: "high",
    title: "Sentiment Decline: Pause Campaigns",
    description: `Customer sentiment is ${ctx.avgSentiment < -0.2 ? "negative" : "declining"}. Propose pausing active campaigns + sending a satisfaction survey.`,
    actionType: "campaign", // campaign.pause
    actionData: {
      action: "pause_campaigns",
      surveyQuestion: "How was your recent experience? Reply 1-5 to rate.",
    },
    estimatedReach: ctx.totalCustomers,
    estimatedRevenue: 0,
    estimatedCost: 0,
  }
}

// ─── 8. A/B test opportunity ────────────────────────────────────────────────

export function detectABTestOpportunity(ctx: R5MarketingContext): R5Opportunity | null {
  // Check if there was a recent broadcast with >100 recipients + >10% response
  // For Phase 1A, we just check if there's enough customer data
  if (ctx.totalCustomers < 100) return null
  const recentBroadcasts = ctx.recentCampaigns.filter((c) => c.type === "broadcast")
  if (recentBroadcasts.length === 0) return null
  // Check if any recent broadcast had >10% response rate
  const highResponse = recentBroadcasts.find((c) => c.responseRate > 0.10)
  if (!highResponse) return null
  return {
    type: "ab_test",
    severity: "low",
    title: "A/B Test Opportunity: Next broadcast",
    description: `A recent broadcast had a >10% response rate. Propose an A/B test for the next broadcast (test subject line, offer type, or send time).`,
    actionType: "broadcast",
    actionData: {
      opportunityType: "ab_test",
      testDimension: "offer_type",
      variantA: "percentage_discount",
      variantB: "flat_discount",
      // Trigger A/B test variant generation by setting the variantB flag
      // (broadcast-generator.ts checks actionData.variantB to decide whether
      // to generate a second LLM variant)
    },
    estimatedReach: ctx.totalCustomers,
    estimatedRevenue: 1000,
    estimatedCost: ctx.totalCustomers * 0.42,
  }
}

// ─── detectAllOpportunities ──────────────────────────────────────────────────
//
// Closed-loop fix: detectSentimentDecline is intentionally excluded from
// the daily-tick aggregator. The Phase 5 sentiment check (in the daily
// tick) pauses campaigns + skips detection when avgSentiment < -0.2 OR
// trend === "down" — the SAME condition detectSentimentDecline uses. So
// if the sentiment is declining, detection is skipped before this
// aggregator runs (so detectSentimentDecline would be dead code here).
//
// The correct architecture for sentiment decline is the event-handler
// path: when R3/R6 emits `sentiment.trend_down`, R5's event-subscriptions.ts
// `handleSentimentDeclineEvent` reacts in real-time by pausing campaigns +
// creating a satisfaction survey broadcast proposal. This is the
// architecture the PRD §3.7 specifies.
//
// detectSentimentDecline remains exported for direct testing + as a
// defense-in-depth fallback (if the Phase 5 sentiment check fails
// silently, a caller could still invoke detectSentimentDecline directly).

export function detectAllOpportunities(ctx: R5MarketingContext): R5Opportunity[] {
  const all = [
    detectFestivalOpportunity(ctx),
    detectChurnWinback(ctx),
    detectSlowStock(ctx),
    detectCrossSell(ctx),
    detectUpsell(ctx),
    detectSeasonalTrend(ctx),
    detectABTestOpportunity(ctx),
  ].filter((o): o is R5Opportunity => o !== null)

  all.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
  return all.slice(0, 5)
}
