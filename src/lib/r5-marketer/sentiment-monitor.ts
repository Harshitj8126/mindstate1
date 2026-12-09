// src/lib/r5-marketer/sentiment-monitor.ts
//
// R5 Marketer — Phase 5: Sentiment Monitor.
//
// Loads the customer sentiment trend from the shared business context +
// decides whether active campaigns should be paused (if avg sentiment is
// declining or strongly negative).
//
// Phase 5 Do Not #4: "Do NOT pause campaigns without the owner's knowledge.
// Always notify via review.draft_ready event."

import { db } from "@/lib/db"
import { sharedContext } from "@/lib/ai-employee-shared-context"

// ─── 4.1 checkSentimentTrend ──────────────────────────────────────────────────
//
// Loads the customer sentiment trend from the shared context. Returns the
// average sentiment (-1..+1), the trend direction, + whether campaigns
// should be paused.
//
// Pause rules (per Phase 5 prompt):
//   - If avgSentiment < -0.2 → shouldPauseCampaigns: true
//   - If trend === "down"    → shouldPauseCampaigns: true

export async function checkSentimentTrend(
  tenantId: string,
): Promise<{
  avgSentiment: number
  trend: "up" | "down" | "stable"
  shouldPauseCampaigns: boolean
}> {
  try {
    const facts = await sharedContext.getSentimentTrend(tenantId)
    if (!facts || facts.length === 0) {
      return { avgSentiment: 0, trend: "stable", shouldPauseCampaigns: false }
    }

    // Map each customer's current sentiment to a numeric value
    const sentimentScore = (s: string) => (s === "positive" ? 1 : s === "negative" ? -1 : 0)
    const avgSentiment = facts.reduce((sum, f) => sum + sentimentScore(f.currentSentiment), 0) / facts.length

    // Trend direction: count declining vs improving customers
    const decliningCount = facts.filter((f) => f.trendDirection === "declining").length
    const improvingCount = facts.filter((f) => f.trendDirection === "improving").length

    let trend: "up" | "down" | "stable" = "stable"
    // Need at least 20% of customers trending in one direction to call it
    const threshold = Math.max(1, Math.ceil(facts.length * 0.2))
    if (decliningCount >= threshold && decliningCount > improvingCount) {
      trend = "down"
    } else if (improvingCount >= threshold && improvingCount > decliningCount) {
      trend = "up"
    }

    // Pause rules
    const shouldPauseCampaigns = avgSentiment < -0.2 || trend === "down"

    return { avgSentiment, trend, shouldPauseCampaigns }
  } catch (err: any) {
    console.error("[r5-sentiment] checkSentimentTrend failed:", err?.message || err)
    return { avgSentiment: 0, trend: "stable", shouldPauseCampaigns: false }
  }
}

// ─── 4.2 pauseActiveCampaigns ─────────────────────────────────────────────────
//
// Pauses all active CampaignSequence rows for the tenant + notifies the owner
// via the review.draft_ready event (consumed by R7 → included in the next
// briefing). Re-uses the existing campaign-executor.pauseActiveCampaigns to
// do the actual updateMany, then layers the notification on top.
//
// Phase 5 Do Not #4: always notify the owner when pausing campaigns.

export async function pauseActiveCampaigns(
  tenantId: string,
): Promise<{ paused: number; notified: boolean }> {
  let paused = 0

  try {
    // Re-use the existing low-level pause from campaign-executor (Phase 3)
    const { pauseActiveCampaigns: doPause } = await import("./campaign-executor")
    const result = await doPause(tenantId)
    paused = result.paused
  } catch (err: any) {
    console.error("[r5-sentiment] pauseActiveCampaigns — campaign-executor call failed:", err?.message || err)
  }

  // Notify the owner via the review.draft_ready event (Phase 5 Do Not #4)
  let notified = false
  try {
    const { publishReviewDraftReady } = await import("./event-publishing")
    await publishReviewDraftReady(
      tenantId,
      null, // no specific proposal — this is a campaign-pause notification
      "campaign_pause",
      `⚠️ ${paused} active campaign(s) paused due to declining customer sentiment. Review the customer satisfaction survey proposal.`,
    )
    notified = true
  } catch (err: any) {
    console.error("[r5-sentiment] pauseActiveCampaigns — notification failed:", err?.message || err)
  }

  // Also record a learning-service-style AiActionLog row (for audit trail)
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R5",
        actionType: "campaign_pause",
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          itemType: "campaign_pause",
          actionId: "sentiment_decline",
          paused,
          notified,
          timestamp: new Date().toISOString(),
        }),
        result: `Paused ${paused} active campaigns due to sentiment decline`,
        duration: 0,
      },
    })
  } catch {}

  return { paused, notified }
}
