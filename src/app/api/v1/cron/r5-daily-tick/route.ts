import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildMarketingContext } from "@/lib/r5-marketer/marketing-context-builder"
import { detectAllOpportunities } from "@/lib/r5-marketer/opportunity-detector"
import { generateAllProposals } from "@/lib/r5-marketer/proposal-generator"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r5-daily-tick?secret=R5_CRON_SECRET
//
// Runs daily at 9 AM IST. For each tenant with AiEmployeeRoleConfig
// { roleId: "R5", isActive: true }:
//   1. buildMarketingContext(tenantId)
//   2. detectAllOpportunities(ctx)
//   3. generateAllProposals(tenantId, opportunities)
//   4. Return: { tenantsProcessed, opportunitiesDetected, proposalsGenerated }

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R5", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true },
  })

  let totals = {
    tenantsProcessed: 0,
    opportunitiesDetected: 0,
    proposalsGenerated: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // Phase 3 deep validation: Initialize R5 for newly-activated tenants (idempotent)
      try {
        const { initializeR5OnActivation } = await import("@/lib/r5-marketer/initialization")
        const prefs = await db.r5MarketingPreferences.findUnique({ where: { tenantId: tenant.id } }).catch(() => null)
        if (!prefs) {
          await initializeR5OnActivation(tenant.id)
          result.initialized = true
        }
      } catch {}

      // P0-8 fix: Re-register event bus subscriptions on EVERY cron invocation
      // (in-process EventEmitter loses subscriptions on serverless cold-starts)
      try {
        const { initializeR5EventSubscriptions } = await import("@/lib/r5-marketer/event-subscriptions")
        initializeR5EventSubscriptions() // idempotent — skips if already initialized
      } catch {}
      try {
        const { initializeR4EventSubscriptions } = await import("@/lib/r4-inventory/event-subscriptions")
        initializeR4EventSubscriptions() // idempotent — skips if already initialized
      } catch {}

      // Closed-loop fix: also register the cross-role subscriptions (includes
      // the R5→R7 review.draft_ready handler that converts R5 proposals into
      // pending_in_briefing AiActionLog rows for the R7 daily briefing).
      try {
        const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
        initializeCrossRoleSubscriptions() // idempotent — skips if already initialized
      } catch {}

      // P1-1 fix: auto-segment customers BEFORE buildMarketingContext so
      // the context reflects the latest segment membership
      try {
        const { autoSegmentCustomers } = await import("@/lib/r5-marketer/auto-segmentation")
        const segResult = await autoSegmentCustomers(tenant.id)
        result.segmentsCreated = segResult.created
        result.segmentsUpdated = segResult.updated
      } catch {}

      // Phase 5: compute R5 preferences BEFORE opportunity detection so the
      // detector can use the latest approval rates + ignored list. (learning-service)
      try {
        const { computeR5Preferences } = await import("@/lib/r5-marketer/learning-service")
        await computeR5Preferences(tenant.id)
      } catch {}

      // Phase 5: check customer sentiment trend BEFORE detection. If
      // sentiment is declining or strongly negative, pause all active
      // campaigns + skip opportunity detection for this tick.
      let sentimentPaused = false
      let cachedSentiment: { avgSentiment: number; trend: "up" | "down" | "stable"; shouldPauseCampaigns: boolean } | undefined
      try {
        const { checkSentimentTrend, pauseActiveCampaigns } = await import("@/lib/r5-marketer/sentiment-monitor")
        const sentiment = await checkSentimentTrend(tenant.id)
        result.sentiment = sentiment
        cachedSentiment = sentiment // cache for buildMarketingContext (avoid duplicate call)
        if (sentiment.shouldPauseCampaigns) {
          const pauseResult = await pauseActiveCampaigns(tenant.id)
          result.sentimentPaused = true
          result.campaignsPaused = pauseResult.paused
          result.campaignsNotified = pauseResult.notified
          sentimentPaused = true
        }
      } catch {}

      if (sentimentPaused) {
        // Skip opportunity detection for this tick — sentiment is too negative
        // to recommend new marketing campaigns. Owner will be notified via the
        // review.draft_ready event published by pauseActiveCampaigns.
        totals.tenantsProcessed++
        tenantResults.push(result)
        continue
      }

      // Closed-loop perf fix: pass the cached sentiment result to
      // buildMarketingContext so it doesn't call checkSentimentTrend again.
      const ctx = await buildMarketingContext(tenant.id, cachedSentiment)
      let opportunities = detectAllOpportunities(ctx)
      result.opportunitiesDetected = opportunities.length
      totals.opportunitiesDetected += opportunities.length
      totals.tenantsProcessed++

      // Phase 5: filter out suppressed opportunities (learning-service).
      // An opportunity type is suppressed if it's in the ignoredOpportunities
      // list OR if its 30-day approval rate is <10% over 5+ occurrences.
      try {
        const { shouldSuppressOpportunity } = await import("@/lib/r5-marketer/learning-service")
        const before = opportunities.length
        const suppressFlags = await Promise.all(
          opportunities.map((opp) =>
            shouldSuppressOpportunity(tenant.id, opp.type).catch(() => false),
          ),
        )
        opportunities = opportunities.filter((_, i) => !suppressFlags[i])
        result.opportunitiesSuppressed = before - opportunities.length
      } catch {}

      // Phase 1B: generate broadcast content for each broadcast-type opportunity
      // + store in the proposal's actionData
      try {
        const { generateBroadcastContent } = await import("@/lib/r5-marketer/broadcast-generator")
        const tenantRow = await db.tenant.findUnique({ where: { id: tenant.id }, select: { name: true } })
        if (tenantRow) {
          let language = "en"
          try {
            const { getBriefingLanguage } = await import("@/lib/r7-assistant/multilingual")
            language = await getBriefingLanguage(tenant.id)
          } catch {}
          for (const opp of opportunities) {
            if (opp.actionType === "broadcast") {
              try {
                const content = await generateBroadcastContent(tenant.id, opp, tenantRow.name, language)
                opp.actionData = { ...opp.actionData, content: content.content }
                if (content.variantB) opp.actionData.variantB = content.variantB
              } catch {}
            }
          }
        }
      } catch {}

      // Phase 2: generate campaign proposals for campaign-type opportunities
      try {
        const { generateCampaignProposal } = await import("@/lib/r5-marketer/campaign-proposal-generator")
        const tenantRow = await db.tenant.findUnique({ where: { id: tenant.id }, select: { name: true, businessType: true } })
        if (tenantRow) {
          for (const opp of opportunities) {
            if (opp.actionType === "campaign") {
              try {
                await generateCampaignProposal(tenant.id, opp, tenantRow.name, tenantRow.businessType)
              } catch {}
            }
          }
        }
      } catch {}

      // Phase 4: generate ASSET promotion proposals for high-severity opportunities
      try {
        const { generateAssetPromotionProposal } = await import("@/lib/r5-marketer/asset-promotion-generator")
        for (const opp of opportunities) {
          if (opp.severity === "high" || opp.type === "festival") {
            try {
              await generateAssetPromotionProposal(tenant.id, opp)
            } catch {}
          }
        }
      } catch {}

      if (opportunities.length > 0) {
        const { created, skipped } = await generateAllProposals(tenant.id, opportunities)
        result.proposalsCreated = created
        result.proposalsSkipped = skipped
        totals.proposalsGenerated += created
      }

      // Phase 1B: track performance of recent broadcasts
      try {
        const { trackAllActiveBroadcasts } = await import("@/lib/r5-marketer/performance-tracker")
        await trackAllActiveBroadcasts(tenant.id)
      } catch {}

      // Phase 5: analyze recent A/B test results + apply insights to
      // R5MarketingPreferences (preferredOfferType, preferredTone,
      // preferredBroadcastTime). Skipped if <3 tests in the last 30 days.
      try {
        const { analyzeABTestResults, applyABTestInsights } = await import("@/lib/r5-marketer/ab-test-analyzer")
        const abSummary = await analyzeABTestResults(tenant.id, 30)
        result.abTestSummary = {
          totalTests: abSummary.totalTests,
          winningVariants: abSummary.winningVariants,
          bestDimension: abSummary.bestPerformingDimension.dimension,
        }
        await applyABTestInsights(tenant.id, abSummary)
      } catch {}
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r5-daily-tick] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R5_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R5_CRON_SECRET env var not set — refusing to run the cron without auth." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}

export async function POST(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R5_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R5_CRON_SECRET env var not set — refusing to run the cron without auth." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}
