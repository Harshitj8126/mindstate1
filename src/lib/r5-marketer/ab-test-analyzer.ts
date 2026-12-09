// src/lib/r5-marketer/ab-test-analyzer.ts
//
// R5 Marketer — Phase 5: A/B Test Results Analyzer.
//
// Aggregates A/B test results across the last N days, identifies the winner
// per test, aggregates by test dimension (subject_line, offer_type, send_time,
// cta, tone), identifies the best-performing dimension, generates insights,
// and applies the insights to R5MarketingPreferences.
//
// Phase 5 Do Not #3: "Do NOT apply A/B test insights with <3 tests. Need
// enough tests for the insight to be statistically meaningful."

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface ABTestSummary {
  totalTests: number
  winningVariants: { variantA: number; variantB: number; tie: number }
  bestPerformingDimension: { dimension: string; improvementPct: number }
  insights: string[]  // e.g., "Percentage discounts outperform flat discounts by 15%"
}

// ─── 2.1 analyzeABTestResults ──────────────────────────────────────────────────
//
// Analyzes all A/B tests in the last `days` days (default 30). For each test:
//   - Compares variant A vs B response + conversion rates.
//   - Identifies the winner (A / B / tie — tie when |conversionA − conversionB| < 2pp).
// Aggregates by test dimension + identifies the best-performing dimension.
// Generates insights for the dashboard.

export async function analyzeABTestResults(
  tenantId: string,
  days: number = 30,
): Promise<ABTestSummary> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  // Load all R5CampaignPerformance rows with an abTestVariant (A or B)
  const rows = await db.r5CampaignPerformance.findMany({
    where: {
      tenantId,
      abTestVariant: { not: null },
      createdAt: { gte: since },
    },
    select: {
      id: true,
      proposalId: true,
      abTestVariant: true,
      abTestDimension: true,
      sentCount: true,
      deliveredCount: true,
      replyCount: true,
      conversionCount: true,
    },
  }).catch(() => [])

  if (rows.length === 0) {
    return {
      totalTests: 0,
      winningVariants: { variantA: 0, variantB: 0, tie: 0 },
      bestPerformingDimension: { dimension: "", improvementPct: 0 },
      insights: ["Not enough A/B test data yet."],
    }
  }

  // Group rows by proposalId (each A/B test produces 2 rows: one A, one B)
  const testsByProposal = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = row.proposalId || row.id
    if (!testsByProposal.has(key)) testsByProposal.set(key, [])
    testsByProposal.get(key)!.push(row)
  }

  // For each test (pair), compute the winner
  const winningVariants = { variantA: 0, variantB: 0, tie: 0 }
  // Per dimension: track total tests + sum of improvement pct (A vs B)
  const dimensionTests: Record<string, number> = {}
  const dimensionImprovement: Record<string, number> = {}
  // Per dimension: track which variant "type" won (for insights)
  // For "offer_type": A = percentage, B = flat (per ab-testing.ts:buildVariantPrompt)
  // For "tone": A = formal, B = casual
  // For "send_time": A = 09:00, B = 18:00
  // For "subject_line": A vs B subject line
  // For "cta": A = reply YES, B = visit us
  const dimensionAWins: Record<string, number> = {}
  const dimensionBWins: Record<string, number> = {}

  for (const [_, pair] of testsByProposal) {
    if (pair.length < 2) continue // not a complete pair
    const variantA = pair.find((r) => r.abTestVariant === "A")
    const variantB = pair.find((r) => r.abTestVariant === "B")
    if (!variantA || !variantB) continue

    const convRateA = variantA.deliveredCount > 0 ? variantA.conversionCount / variantA.deliveredCount : 0
    const convRateB = variantB.deliveredCount > 0 ? variantB.conversionCount / variantB.deliveredCount : 0
    const diff = Math.abs(convRateA - convRateB)
    const winner: "A" | "B" | "tie" = diff < 0.02 ? "tie" : convRateA > convRateB ? "A" : "B"

    if (winner === "A") winningVariants.variantA++
    else if (winner === "B") winningVariants.variantB++
    else winningVariants.tie++

    // Determine the dimension (prefer the row's stored abTestDimension; fall back
    // to the proposal's actionData.testDimension via a JOIN)
    let dimension = variantA.abTestDimension || variantB.abTestDimension
    if (!dimension && variantA.proposalId) {
      const proposal = await db.aiActionProposal.findUnique({
        where: { id: variantA.proposalId },
        select: { actionData: true },
      }).catch(() => null)
      if (proposal) {
        try {
          const data = JSON.parse(proposal.actionData || "{}")
          if (data.testDimension) dimension = data.testDimension
        } catch {}
      }
    }
    if (!dimension) dimension = "unknown"

    dimensionTests[dimension] = (dimensionTests[dimension] || 0) + 1
    // Improvement pct = (winner conversion rate − loser conversion rate) × 100
    const improvementPct = diff * 100
    dimensionImprovement[dimension] = (dimensionImprovement[dimension] || 0) + improvementPct
    if (winner === "A") dimensionAWins[dimension] = (dimensionAWins[dimension] || 0) + 1
    else if (winner === "B") dimensionBWins[dimension] = (dimensionBWins[dimension] || 0) + 1
  }

  // Identify the best-performing dimension (highest average improvement)
  let bestDimension = ""
  let bestImprovementPct = 0
  for (const [dim, totalTests] of Object.entries(dimensionTests)) {
    if (totalTests === 0) continue
    const avgImprovement = dimensionImprovement[dim] / totalTests
    if (avgImprovement > bestImprovementPct) {
      bestImprovementPct = avgImprovement
      bestDimension = dim
    }
  }

  // Generate insights (Phase 5 — minimum 3 tests per dimension for the insight
  // to be statistically meaningful — Do Not #3)
  const insights: string[] = []
  for (const [dim, totalTests] of Object.entries(dimensionTests)) {
    if (totalTests < 3) continue // Do Not #3
    const aWins = dimensionAWins[dim] || 0
    const bWins = dimensionBWins[dim] || 0
    const avgImprovement = dimensionImprovement[dim] / totalTests
    if (aWins > bWins) {
      insights.push(`${dimensionLabel(dim, "A")} outperforms ${dimensionLabel(dim, "B")} by ${avgImprovement.toFixed(1)}pp (A won ${aWins}/${totalTests} tests).`)
    } else if (bWins > aWins) {
      insights.push(`${dimensionLabel(dim, "B")} outperforms ${dimensionLabel(dim, "A")} by ${avgImprovement.toFixed(1)}pp (B won ${bWins}/${totalTests} tests).`)
    } else {
      insights.push(`${dimensionLabel(dim, "A")} and ${dimensionLabel(dim, "B")} are tied (${totalTests} tests, ${avgImprovement.toFixed(1)}pp avg improvement).`)
    }
  }
  if (insights.length === 0) {
    insights.push("Not enough A/B test data yet — need at least 3 tests per dimension.")
  }

  return {
    totalTests: testsByProposal.size,
    winningVariants,
    bestPerformingDimension: { dimension: bestDimension, improvementPct: bestImprovementPct },
    insights,
  }
}

// ─── 2.2 applyABTestInsights ──────────────────────────────────────────────────
//
// Updates R5MarketingPreferences with the A/B test insights. Only applies
// when there are >=3 tests per dimension (Phase 5 Do Not #3).
//
// Mapping (per ab-testing.ts:buildVariantPrompt):
//   - offer_type:  A = percentage discount → preferredOfferType: "percentage"
//                  B = flat discount       → preferredOfferType: "flat"
//   - tone:        A = formal              → preferredTone: "formal"
//                  B = casual              → preferredTone: "casual"
//   - send_time:   A = 09:00              → preferredBroadcastTime: "09:00"
//                  B = 18:00              → preferredBroadcastTime: "18:00"

export async function applyABTestInsights(
  tenantId: string,
  summary: ABTestSummary,
): Promise<void> {
  // Phase 5 Do Not #3: need at least 3 tests total to apply any insights
  if (summary.totalTests < 3) {
    console.log(`[r5-ab-analyzer] applyABTestInsights skipped — only ${summary.totalTests} tests (need >= 3)`)
    return
  }

  // Re-analyze per-dimension winner counts (re-derive from the same data the
  // summary was built from — but the summary doesn't carry the per-dimension
  // winner counts. So we re-run a lightweight aggregation here.)
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const rows = await db.r5CampaignPerformance.findMany({
    where: {
      tenantId,
      abTestVariant: { not: null },
      createdAt: { gte: since },
    },
    select: {
      proposalId: true,
      abTestVariant: true,
      abTestDimension: true,
      deliveredCount: true,
      conversionCount: true,
    },
  }).catch(() => [])

  // Group by proposalId → pair → compute winner per dimension
  const dimensionAWins: Record<string, number> = {}
  const dimensionBWins: Record<string, number> = {}
  const dimensionTotal: Record<string, number> = {}

  const byProposal = new Map<string, typeof rows>()
  for (const r of rows) {
    const k = r.proposalId || ""
    if (!byProposal.has(k)) byProposal.set(k, [])
    byProposal.get(k)!.push(r)
  }
  for (const [_, pair] of byProposal) {
    if (pair.length < 2) continue
    const a = pair.find((r) => r.abTestVariant === "A")
    const b = pair.find((r) => r.abTestVariant === "B")
    if (!a || !b) continue
    const convA = a.deliveredCount > 0 ? a.conversionCount / a.deliveredCount : 0
    const convB = b.deliveredCount > 0 ? b.conversionCount / b.deliveredCount : 0
    const diff = Math.abs(convA - convB)
    if (diff < 0.02) continue // tie — no signal
    const dim = a.abTestDimension || b.abTestDimension || "unknown"
    dimensionTotal[dim] = (dimensionTotal[dim] || 0) + 1
    if (convA > convB) dimensionAWins[dim] = (dimensionAWins[dim] || 0) + 1
    else dimensionBWins[dim] = (dimensionBWins[dim] || 0) + 1
  }

  // Determine the preference updates (only with >= 3 tests per dimension)
  let preferredOfferType: string | null = null
  let preferredTone: string | null = null
  let preferredBroadcastTime: string | null = null

  if ((dimensionTotal["offer_type"] || 0) >= 3) {
    if ((dimensionAWins["offer_type"] || 0) > (dimensionBWins["offer_type"] || 0)) {
      preferredOfferType = "percentage"
    } else if ((dimensionBWins["offer_type"] || 0) > (dimensionAWins["offer_type"] || 0)) {
      preferredOfferType = "flat"
    }
  }
  if ((dimensionTotal["tone"] || 0) >= 3) {
    if ((dimensionAWins["tone"] || 0) > (dimensionBWins["tone"] || 0)) {
      preferredTone = "formal"
    } else if ((dimensionBWins["tone"] || 0) > (dimensionAWins["tone"] || 0)) {
      preferredTone = "casual"
    }
  }
  if ((dimensionTotal["send_time"] || 0) >= 3) {
    if ((dimensionAWins["send_time"] || 0) > (dimensionBWins["send_time"] || 0)) {
      preferredBroadcastTime = "09:00"
    } else if ((dimensionBWins["send_time"] || 0) > (dimensionAWins["send_time"] || 0)) {
      preferredBroadcastTime = "18:00"
    }
  }

  // Read existing prefs so we don't blow away fields we didn't compute
  const existing = await db.r5MarketingPreferences.findUnique({ where: { tenantId } }).catch(() => null)
  const update: any = {}
  if (preferredOfferType) update.preferredOfferType = preferredOfferType
  if (preferredTone) update.preferredTone = preferredTone
  if (preferredBroadcastTime) update.preferredBroadcastTime = preferredBroadcastTime

  if (Object.keys(update).length === 0) {
    console.log("[r5-ab-analyzer] applyABTestInsights — no preferences to update (insufficient signal)")
    return
  }

  await db.r5MarketingPreferences.upsert({
    where: { tenantId },
    create: {
      tenantId,
      preferredOfferType,
      preferredTone,
      preferredBroadcastTime,
      approvedCampaignTypes: existing?.approvedCampaignTypes ?? null,
      ignoredOpportunities: existing?.ignoredOpportunities ?? null,
    },
    update,
  }).catch((err: any) => {
    console.error("[r5-ab-analyzer] upsert R5MarketingPreferences failed:", err?.message || err)
  })

  console.log(`[r5-ab-analyzer] applied A/B test insights: ${JSON.stringify(update)}`)
}

// ─── Helper: human-readable label for the dimension variant ──────────────────

function dimensionLabel(dimension: string, variant: "A" | "B"): string {
  if (dimension === "offer_type") return variant === "A" ? "Percentage discounts" : "Flat discounts"
  if (dimension === "tone") return variant === "A" ? "Formal tone" : "Casual tone"
  if (dimension === "send_time") return variant === "A" ? "9 AM sends" : "6 PM sends"
  if (dimension === "subject_line") return variant === "A" ? "Variant A subject" : "Variant B subject"
  if (dimension === "cta") return variant === "A" ? "Reply-YES CTA" : "Visit-us CTA"
  return `Variant ${variant}`
}
