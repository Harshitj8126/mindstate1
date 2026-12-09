// src/lib/r6-backoffice/event-publishing.ts
//
// R6 Back-Office Assistant — Phase 1A + Phase 2: Event Publishing.
// publishR6Event + publishReviewDraftReady (Phase 1A)
// + publishCashflowShortfall, publishCashflowAnomaly, publishTicketAiCreated,
//   publishComplianceDeadlineApproaching (Phase 2).
// Emits to eventBus + writes AiActionLog audit row.

import { db } from "@/lib/db"
import { eventBus, type EventTopic } from "../ai-employee-event-bus"

export async function publishR6Event(
  tenantId: string,
  topic: EventTopic,
  data: Record<string, any>,
): Promise<void> {
  try {
    await eventBus.emit(topic, { tenantId, roleId: "R6", data })
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R6",
        actionType: `event:${topic}`,
        behaviorMode: "predictive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ topic, dataKeys: Object.keys(data) }),
        result: `Published event: ${topic}`,
        duration: 0,
      },
    })
  } catch (err: any) {
    console.error("[r6-events] publishR6Event failed:", err?.message || err)
  }
}

export async function publishReviewDraftReady(
  tenantId: string,
  proposalId: string,
  proposalType: string,
  title: string,
): Promise<void> {
  await publishR6Event(tenantId, "review.draft_ready", {
    proposalId, proposalType, title, source: "R6",
  })
}

// ─── Phase 2: 4 new publishers ──────────────────────────────────────────────────

export async function publishCashflowShortfall(
  tenantId: string,
  forecast: any,
): Promise<void> {
  await publishR6Event(tenantId, "cashflow.shortfall_predicted", {
    shortfallDay: forecast.next7Days?.shortfallDay,
    endBalance: forecast.next7Days?.endBalance,
    redThreshold: 10000,
    sources: forecast.sources,
    detectedAt: new Date().toISOString(),
    source: "R6",
  })
}

export async function publishCashflowAnomaly(
  tenantId: string,
  divergencePct: number,
  actual: number,
  forecast: number,
): Promise<void> {
  await publishR6Event(tenantId, "cashflow.anomaly_detected", {
    divergencePct,
    actual,
    forecast,
    detectedAt: new Date().toISOString(),
    source: "R6",
  })
}

export async function publishTicketAiCreated(
  tenantId: string,
  ticketId: string,
  ticketType: string,
  reason: string,
): Promise<void> {
  await publishR6Event(tenantId, "ticket.ai_created", {
    ticketId,
    ticketType,
    reason,
    createdAt: new Date().toISOString(),
    source: "R6",
  })
}

export async function publishComplianceDeadlineApproaching(
  tenantId: string,
  complianceType: string,
  dueDate: string,
  daysUntil: number,
  severity: string,
): Promise<void> {
  await publishR6Event(tenantId, "compliance.deadline_approaching", {
    complianceType,
    dueDate,
    daysUntil,
    severity,
    detectedAt: new Date().toISOString(),
    source: "R6",
  })
}
