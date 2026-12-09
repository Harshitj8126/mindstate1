// src/lib/r5-marketer/event-publishing.ts
//
// R5 Marketer — Phase 3: Event Publishing.
//
// R5 publishes 3 events to the cross-agent event bus:
//   1. campaign.proposed — when R5 creates a campaign proposal → R6 checks compliance
//   2. review.draft_ready — when R5 creates any proposal → R7 includes in the next briefing
//   3. broadcast.sent — when R5 executes an approved broadcast → R6 tracks in the marketing report
//
// Phase 3 Do Not #4: Event payloads use customer IDs, not phone numbers or names.

import { db } from "@/lib/db"
import { eventBus, type EventTopic } from "../ai-employee-event-bus"

// ─── 2.2 publishR5Event ──────────────────────────────────────────────────────

export async function publishR5Event(
  tenantId: string,
  topic: EventTopic,
  data: Record<string, any>,
): Promise<void> {
  try {
    // Emit to the event bus (notifies subscribers in real-time)
    await eventBus.emit(topic, { tenantId, roleId: "R5", data })

    // Record in AiActionLog (for audit trail)
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R5",
        actionType: `event:${topic}`,
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ topic, dataKeys: Object.keys(data) }),
        result: `Published event: ${topic}`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r5-events] publishR5Event failed:", err?.message || err)
  }
}

// ─── 2.3 Convenience functions for the 3 published events ────────────────────

export async function publishCampaignProposed(
  tenantId: string,
  proposalId: string,
  campaignType: string,
  estimatedReach: number,
  estimatedRevenue: number,
): Promise<void> {
  await publishR5Event(tenantId, "campaign.proposed", {
    proposalId,
    campaignType,
    estimatedReach,
    estimatedRevenue,
    source: "R5",
  })
}

export async function publishReviewDraftReady(
  tenantId: string,
  proposalId: string | null,
  proposalType: string,
  title: string,
): Promise<void> {
  await publishR5Event(tenantId, "review.draft_ready", {
    proposalId,
    proposalType,
    title,
    source: "R5",
  })
}

export async function publishBroadcastSent(
  tenantId: string,
  broadcastId: string,
  recipientCount: number,
  sentCount: number,
): Promise<void> {
  await publishR5Event(tenantId, "broadcast.sent", {
    broadcastId,
    recipientCount,
    sentCount,
    source: "R5",
  })
}
