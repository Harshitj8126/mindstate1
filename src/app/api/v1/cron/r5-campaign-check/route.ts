import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { processCampaignSteps } from "@/lib/campaign-engine"
import { trackCampaignPerformance } from "@/lib/r5-marketer/campaign-executor"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r5-campaign-check?secret=R5_CRON_SECRET
//
// Runs every 15 minutes. For each tenant with R5 active:
//   1. Process due campaign steps (send scheduled WhatsApp messages)
//   2. Track performance for active campaigns
//   3. Propose pausing underperforming campaigns (<2% response after all steps)

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R5", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true },
  })

  // Closed-loop fix: re-register the cross-role + R5 event subscriptions on
  // every cron invocation. The r5-campaign-check cron runs every 15 min +
  // creates campaign_pause proposals (which publish review.draft_ready for
  // R7 to include in the briefing). Without this registration, on a cold-start
  // the review.draft_ready events from campaign_pause proposals would be lost.
  try {
    const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
    initializeCrossRoleSubscriptions()
  } catch {}
  try {
    const { initializeR5EventSubscriptions } = await import("@/lib/r5-marketer/event-subscriptions")
    initializeR5EventSubscriptions()
  } catch {}

  let totals = { tenantsProcessed: 0, stepsSent: 0, campaignsTracked: 0, pausedProposals: 0, errors: 0 }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Process due campaign steps
      try {
        const { processCampaignSteps } = await import("@/lib/campaign-engine")
        const processResult = await processCampaignSteps(tenant.id)
        result.stepsChecked = processResult.checked
        result.stepsSent = processResult.sent
        totals.stepsSent += processResult.sent
      } catch {}

      // 2. Track performance for active campaigns
      try {
        const activeCampaigns = await db.campaignSequence.findMany({
          where: { tenantId: tenant.id, status: "active" },
          select: { id: true },
        })
        for (const campaign of activeCampaigns) {
          await trackCampaignPerformance(campaign.id)
          totals.campaignsTracked++
        }
        result.campaignsTracked = activeCampaigns.length
      } catch {}

      // 3. Propose pausing underperforming campaigns
      try {
        const activeCampaigns = await db.campaignSequence.findMany({
          where: { tenantId: tenant.id, status: "active" },
          select: { id: true, name: true },
        })
        for (const campaign of activeCampaigns) {
          const perf = await db.r5CampaignPerformance.findFirst({
            where: { campaignSequenceId: campaign.id },
          })
          if (perf && perf.sentCount > 50) {
            const responseRate = perf.sentCount > 0 ? perf.replyCount / perf.sentCount : 0
            const deliveryRate = perf.sentCount > 0 ? perf.deliveredCount / perf.sentCount : 0
            // P1-10 fix: dedup — check if a pending pause proposal already exists for this campaign
            const existingPause = await db.aiActionProposal.findFirst({
              where: {
                tenantId: tenant.id,
                roleId: "R5",
                proposalType: "campaign_pause",
                status: "pending",
                actionData: { contains: campaign.id },
              },
              select: { id: true },
            }).catch(() => null)
            // P1-11 fix: check both response rate <2% OR delivery rate <80%
            if (!existingPause && (responseRate < 0.02 || deliveryRate < 0.80)) {
              // <2% response — propose pausing
              await db.aiActionProposal.create({
                data: {
                  tenantId: tenant.id,
                  roleId: "R5",
                  proposalType: "campaign_pause",
                  title: `Pause Campaign: ${campaign.name}`,
                  description: `Campaign "${campaign.name}" has a ${(responseRate * 100).toFixed(1)}% response rate (below 2% threshold). Propose pausing.`,
                  actionData: JSON.stringify({
                    source: "r5_marketer",
                    type: "campaign_pause",
                    campaignSequenceId: campaign.id,
                  }),
                  status: "pending",
                  autonomyTier: 2,
                  priority: "low",
                },
              })
              totals.pausedProposals++
            }
          }
        }
      } catch {}

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r5-campaign-check] tenant ${tenant.id} failed:`, err?.message || err)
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
