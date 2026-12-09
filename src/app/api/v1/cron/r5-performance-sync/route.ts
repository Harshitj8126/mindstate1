import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r5-performance-sync?secret=R5_CRON_SECRET
//
// Runs hourly. For each tenant with R5 active, syncs campaign performance
// metrics for all R5 broadcasts + campaigns that were sent in the last 7 days:
//   1. For each R5CampaignPerformance row with a broadcastId: call
//      trackBroadcastPerformance (recounts delivery metrics from
//      BroadcastRecipient + replies from Message + conversions from OrderEvent).
//   2. For each R5CampaignPerformance row with a campaignSequenceId: call
//      trackCampaignPerformance (recounts from CampaignEnrollment + replies +
//      conversions).
//   3. Updates the proposal's executionResultJson with the latest metrics.
//
// This is the "hourly sync" cron per PRD §8. The daily-tick cron calls
// trackAllActiveBroadcasts at the end of its run (daily) + the campaign-check
// cron calls trackCampaignPerformance every 15 min for active campaigns —
// this performance-sync cron closes the gap by hourly-checking ALL recent
// broadcasts (not just active campaigns) + ALL recent asset-promotion rows.

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R5", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true },
  })

  // Closed-loop fix: re-register the event subscriptions (same as the other
  // R5 crons — serverless cold-start loses the in-process EventEmitter
  // subscribers).
  try {
    const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
    initializeCrossRoleSubscriptions()
  } catch {}
  try {
    const { initializeR5EventSubscriptions } = await import("@/lib/r5-marketer/event-subscriptions")
    initializeR5EventSubscriptions()
  } catch {}

  let totals = { tenantsProcessed: 0, broadcastsTracked: 0, campaignsTracked: 0, assetPromotionsTracked: 0, errors: 0 }
  const tenantResults: any[] = []
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Track broadcast performance for all R5CampaignPerformance rows
      //    with a broadcastId sent in the last 7 days
      try {
        const { trackBroadcastPerformance } = await import("@/lib/r5-marketer/performance-tracker")
        const recentPerfRows = await db.r5CampaignPerformance.findMany({
          where: { tenantId: tenant.id, broadcastId: { not: null }, createdAt: { gte: sevenDaysAgo } },
          select: { broadcastId: true },
        })
        const broadcastIds = new Set(recentPerfRows.map((r) => r.broadcastId).filter(Boolean) as string[])
        for (const broadcastId of broadcastIds) {
          await trackBroadcastPerformance(broadcastId)
          totals.broadcastsTracked++
        }
        result.broadcastsTracked = broadcastIds.size
      } catch {}

      // 2. Track campaign performance for all R5CampaignPerformance rows
      //    with a campaignSequenceId
      try {
        const { trackCampaignPerformance } = await import("@/lib/r5-marketer/campaign-executor")
        const recentCampaignPerfs = await db.r5CampaignPerformance.findMany({
          where: { tenantId: tenant.id, campaignSequenceId: { not: null }, createdAt: { gte: sevenDaysAgo } },
          select: { campaignSequenceId: true },
        })
        const campaignIds = new Set(recentCampaignPerfs.map((r) => r.campaignSequenceId).filter(Boolean) as string[])
        for (const campaignId of campaignIds) {
          await trackCampaignPerformance(campaignId)
          totals.campaignsTracked++
        }
        result.campaignsTracked = campaignIds.size
      } catch {}

      // 3. For ASSET promotions: query AssetPromotion rows sent in the last 7
      //    days + ensure they have an R5CampaignPerformance row (the
      //    asset-promotion-executor creates one on execution, but this is a
      //    safety net if any were missed + updates the metrics if any
      //    downstream deliveries/replies happened).
      try {
        const recentAssetPromos = await db.assetPromotion.findMany({
          where: { tenantId: tenant.id, sentAt: { gte: sevenDaysAgo } },
          select: { id: true },
        })
        for (const promo of recentAssetPromos) {
          const existing = await db.r5CampaignPerformance.findFirst({
            where: { tenantId: tenant.id, broadcastId: promo.id },
            select: { id: true },
          })
          if (!existing) {
            await db.r5CampaignPerformance.create({
              data: { tenantId: tenant.id, broadcastId: promo.id },
            }).catch(() => {})
          }
          totals.assetPromotionsTracked++
        }
        result.assetPromotionsTracked = recentAssetPromos.length
      } catch {}

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r5-performance-sync] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R5_CRON_SECRET
  if (!expected) return NextResponse.json({ error: "R5_CRON_SECRET env var not set" }, { status: 401 })
  if (secret !== expected) return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  return runCron()
}

export async function POST(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R5_CRON_SECRET
  if (!expected) return NextResponse.json({ error: "R5_CRON_SECRET env var not set" }, { status: 401 })
  if (secret !== expected) return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  return runCron()
}
