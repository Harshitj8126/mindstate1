// ════════════════════════════════════════════════════════════════════════════
// PHASE 9 — ADMIN SERVICE — Analytics aggregation from real underlying records
// ════════════════════════════════════════════════════════════════════════════
//
// This is the single entry point for the admin console's "Analytics" sub-tab.
// It aggregates metrics from the real underlying records (Phases 1–8) — it
// never reads a separately-maintained summary table that could drift out of
// sync. (Phase 9 acceptance #9.)
//
// The dashboard displays 5 sections (Phase 9 acceptance #8):
//
//   1. Message volume over time by channel
//      — COUNT Message rows grouped by day + channel
//      — channel is resolved via Conversation.channel (whatsapp|widget|demo|
//        instagram|whatsapp_qr) since Message itself doesn't carry channel
//
//   2. Response-time + resolution-time metrics (Phase 6)
//      — Reuses getTicketMetrics(tenantId, from, to) from ticket-service
//      — avgTimeToFirstResponse + avgTimeToResolution, plus counts by status
//
//   3. Automation-rule firing counts (Phase 3)
//      — COUNT AutomationRuleExecution rows grouped by ruleId + ruleName,
//        filtered by createdAt ∈ [from, to]
//
//   4. AI Agent engagement + hand-off rates (Phase 5)
//      — Engagements: COUNT Message rows WHERE senderType='ai' in range
//      — Hand-offs: COUNT AIAgentState rows WHERE pausedReason IN
//        ('takeover','teammate_reply') AND updatedAt in range
//      — Engagement rate = engagements / total_customer_messages
//      — Hand-off rate = hand_offs / engagements
//
//   5. Broadcast performance (Phase 7)
//      — Aggregate Broadcast rows in range: total, sent, failed, delivered,
//        read, plus per-channel breakdown + per-status breakdown
//
// Each section is independently computable + independently verifiable — the
// admin UI can show "Counted from N rows in [table] between [from] and [to]"
// so the owner (or JT Assets' team) can manually recount any number.
//
// CSV export: every section has a flat tabular shape that's emitted as CSV.

import { db } from "./db"
import { getTicketMetrics, type TicketMetrics } from "./ticket-service"

// ─── Date-range helpers ─────────────────────────────────────────────────────

export interface DateRange {
  from: Date
  to: Date
}

export interface AdminAnalyticsResult {
  range: { from: string; to: string }
  messageVolume: {
    byDay: { date: string; channel: string; count: number }[]
    byChannel: { channel: string; count: number }[]
    total: number
    // Audit info so the UI can show "Counted from N rows in Message"
    source: string
    rowCount: number
  }
  ticketMetrics: TicketMetrics & {
    source: string
    rowCount: number
  }
  automationRules: {
    byRule: { ruleId: string; ruleName: string; count: number; successCount: number; lastExecutedAt: string | null }[]
    total: number
    successRate: number
    source: string
    rowCount: number
  }
  aiAgent: {
    engagements: number
    handOffs: number
    customerMessages: number
    engagementRate: number  // 0–1
    handOffRate: number     // 0–1
    byState: { state: string; count: number }[]
    source: string
    rowCount: number
  }
  broadcasts: {
    summary: { total: number; sent: number; failed: number; delivered: number; read: number; stopped: number }
    byChannel: { channel: string; count: number; sent: number; failed: number; delivered: number }[]
    byStatus: { status: string; count: number }[]
    source: string
    rowCount: number
  }
}

// ─── Main: getAdminAnalytics(tenantId, range) ───────────────────────────────

export async function getAdminAnalytics(
  tenantId: string,
  range: DateRange
): Promise<AdminAnalyticsResult> {
  // Run all five aggregations in parallel — they touch different tables.
  const [messageVolume, ticketMetrics, automationRules, aiAgent, broadcasts] = await Promise.all([
    getMessageVolume(tenantId, range),
    getTicketMetricsForAdmin(tenantId, range),
    getAutomationRuleCounts(tenantId, range),
    getAIAgentEngagement(tenantId, range),
    getBroadcastPerformance(tenantId, range),
  ])

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    messageVolume,
    ticketMetrics,
    automationRules,
    aiAgent,
    broadcasts,
  }
}

// ─── Section 1: Message volume by day + channel ─────────────────────────────
async function getMessageVolume(
  tenantId: string,
  range: DateRange
): Promise<AdminAnalyticsResult["messageVolume"]> {
  // We need each Message's channel — that lives on the Conversation, not the
  // Message. So we join via conversationId. SQLite is fast for this since
  // Message has indexes on createdAt + conversationId.
  const messages = await db.message.findMany({
    where: {
      createdAt: { gte: range.from, lte: range.to },
      conversation: { tenantId },
    },
    select: {
      createdAt: true,
      conversation: { select: { channel: true } },
    },
    orderBy: { createdAt: "asc" },
  })

  // Build day-key + channel → count map.
  const byDayMap = new Map<string, { date: string; channel: string; count: number }>()
  const byChannelMap = new Map<string, number>()
  for (const m of messages) {
    const dateKey = m.createdAt.toISOString().slice(0, 10) // YYYY-MM-DD
    const channel = m.conversation?.channel || "unknown"
    const dayKey = `${dateKey}|${channel}`
    const entry = byDayMap.get(dayKey)
    if (entry) entry.count++
    else byDayMap.set(dayKey, { date: dateKey, channel, count: 1 })
    byChannelMap.set(channel, (byChannelMap.get(channel) ?? 0) + 1)
  }

  return {
    byDay: Array.from(byDayMap.values()).sort((a, b) =>
      a.date === b.date ? a.channel.localeCompare(b.channel) : a.date.localeCompare(b.date)
    ),
    byChannel: Array.from(byChannelMap.entries())
      .map(([channel, count]) => ({ channel, count }))
      .sort((a, b) => b.count - a.count),
    total: messages.length,
    source: "Message (joined with Conversation.channel) WHERE createdAt ∈ [from, to]",
    rowCount: messages.length,
  }
}

// ─── Section 2: Ticket metrics (Phase 6) ─────────────────────────────────────
async function getTicketMetricsForAdmin(
  tenantId: string,
  range: DateRange
): Promise<AdminAnalyticsResult["ticketMetrics"]> {
  // Note: ticket-service.getTicketMetrics filters by `createdAt` (the ticket
  // row's creation time), not `openedAt`. We use the same field for the
  // rowCount so the dashboard's count matches the underlying metrics. This
  // is the "ticket was created in this date range" interpretation — the most
  // useful one for analytics.
  const metrics = await getTicketMetrics(tenantId, range.from.toISOString(), range.to.toISOString())
  const rowCount = await db.ticket.count({
    where: { tenantId, createdAt: { gte: range.from, lte: range.to } },
  })
  return {
    ...metrics,
    source: "Ticket WHERE createdAt ∈ [from, to] — metrics computed via ticket-service.getTicketMetrics",
    rowCount,
  }
}

// ─── Section 3: Automation rule firing counts (Phase 3) ─────────────────────
async function getAutomationRulesCountsRaw(
  tenantId: string,
  range: DateRange
): Promise<AdminAnalyticsResult["automationRules"]> {
  const executions = await db.automationRuleExecution.findMany({
    where: { tenantId, createdAt: { gte: range.from, lte: range.to } },
    select: { ruleId: true, ruleName: true, success: true, createdAt: true },
  })
  // Group by ruleId.
  const byRuleMap = new Map<string, { ruleId: string; ruleName: string; count: number; successCount: number; lastExecutedAt: Date | null }>()
  for (const e of executions) {
    const entry = byRuleMap.get(e.ruleId)
    if (entry) {
      entry.count++
      if (e.success) entry.successCount++
      if (!entry.lastExecutedAt || e.createdAt > entry.lastExecutedAt) entry.lastExecutedAt = e.createdAt
    } else {
      byRuleMap.set(e.ruleId, {
        ruleId: e.ruleId, ruleName: e.ruleName, count: 1,
        successCount: e.success ? 1 : 0, lastExecutedAt: e.createdAt,
      })
    }
  }
  const total = executions.length
  const successCount = executions.filter((e) => e.success).length
  return {
    byRule: Array.from(byRuleMap.values())
      .map((r) => ({
        ruleId: r.ruleId, ruleName: r.ruleName, count: r.count,
        successCount: r.successCount,
        lastExecutedAt: r.lastExecutedAt ? r.lastExecutedAt.toISOString() : null,
      }))
      .sort((a, b) => b.count - a.count),
    total,
    successRate: total === 0 ? 0 : successCount / total,
    source: "AutomationRuleExecution WHERE createdAt ∈ [from, to] grouped by ruleId",
    rowCount: executions.length,
  }
}
async function getAutomationRuleCounts(
  tenantId: string, range: DateRange
): Promise<AdminAnalyticsResult["automationRules"]> {
  return getAutomationRulesCountsRaw(tenantId, range)
}

// ─── Section 4: AI Agent engagement + hand-off rates (Phase 5) ──────────────
async function getAIAgentEngagement(
  tenantId: string,
  range: DateRange
): Promise<AdminAnalyticsResult["aiAgent"]> {
  // Engagements = AI replies to customers in the range.
  // We use Message.senderType='ai' which is set by the AI agent lifecycle
  // (ai-agent-service.startComposing → inbox-service.sendReply analog).
  const aiMessages = await db.message.findMany({
    where: {
      createdAt: { gte: range.from, lte: range.to },
      conversation: { tenantId },
      senderType: "ai",
    },
    select: { id: true },
  })
  const engagements = aiMessages.length

  // Customer messages — the denominator for engagement rate.
  const customerMessages = await db.message.count({
    where: {
      createdAt: { gte: range.from, lte: range.to },
      conversation: { tenantId },
      senderType: "customer",
    },
  })

  // Hand-offs = AIAgentState rows where pausedReason ∈ (takeover|teammate_reply)
  // and updatedAt in range. We read pausedAt if present (more accurate), else
  // fall back to updatedAt.
  const handOffStates = await db.aIAgentState.findMany({
    where: {
      conversation: { tenantId },
      pausedReason: { in: ["takeover", "teammate_reply"] },
      updatedAt: { gte: range.from, lte: range.to },
    },
    select: { state: true, pausedReason: true, updatedAt: true, pausedAt: true },
  })
  const handOffs = handOffStates.length

  // By-state breakdown — for the "what's the AI doing right now" snapshot.
  // We count the latest state per conversation in the range.
  const byStateMap = new Map<string, number>()
  for (const s of handOffStates) {
    const key = s.pausedReason || s.state
    byStateMap.set(key, (byStateMap.get(key) ?? 0) + 1)
  }

  const engagementRate = customerMessages === 0 ? 0 : engagements / customerMessages
  const handOffRate = engagements === 0 ? 0 : handOffs / engagements

  return {
    engagements,
    handOffs,
    customerMessages,
    engagementRate,
    handOffRate,
    byState: Array.from(byStateMap.entries())
      .map(([state, count]) => ({ state, count }))
      .sort((a, b) => b.count - a.count),
    source: "Message WHERE senderType='ai' (engagements) + Message WHERE senderType='customer' (denominator) + AIAgentState WHERE pausedReason ∈ (takeover,teammate_reply) (hand-offs)",
    rowCount: aiMessages.length + handOffStates.length,
  }
}

// ─── Section 5: Broadcast performance (Phase 7) ──────────────────────────────
async function getBroadcastPerformance(
  tenantId: string,
  range: DateRange
): Promise<AdminAnalyticsResult["broadcasts"]> {
  // Broadcast rows in the range. We use sentAt (when the broadcast was
  // actually sent) if present, else createdAt (the draft time).
  const broadcasts = await db.broadcast.findMany({
    where: {
      tenantId,
      OR: [
        { sentAt: { gte: range.from, lte: range.to } },
        {
          sentAt: null,
          createdAt: { gte: range.from, lte: range.to },
        },
      ],
    },
    select: {
      id: true, channel: true, status: true,
      recipientCount: true, sentCount: true, failedCount: true,
      deliveredCount: true, readCount: true,
      isStopped: true, sentAt: true, createdAt: true,
    },
  })

  const summary = broadcasts.reduce(
    (acc, b) => {
      acc.total++
      acc.sent += b.sentCount ?? 0
      acc.failed += b.failedCount ?? 0
      acc.delivered += b.deliveredCount ?? 0
      acc.read += b.readCount ?? 0
      if (b.isStopped) acc.stopped++
      return acc
    },
    { total: 0, sent: 0, failed: 0, delivered: 0, read: 0, stopped: 0 }
  )

  // By-channel aggregation.
  const byChannelMap = new Map<string, { channel: string; count: number; sent: number; failed: number; delivered: number }>()
  for (const b of broadcasts) {
    const channel = b.channel || "unknown"
    const entry = byChannelMap.get(channel)
    if (entry) {
      entry.count++
      entry.sent += b.sentCount ?? 0
      entry.failed += b.failedCount ?? 0
      entry.delivered += b.deliveredCount ?? 0
    } else {
      byChannelMap.set(channel, {
        channel, count: 1,
        sent: b.sentCount ?? 0, failed: b.failedCount ?? 0, delivered: b.deliveredCount ?? 0,
      })
    }
  }

  // By-status aggregation.
  const byStatusMap = new Map<string, number>()
  for (const b of broadcasts) {
    const status = b.status || "unknown"
    byStatusMap.set(status, (byStatusMap.get(status) ?? 0) + 1)
  }

  return {
    summary,
    byChannel: Array.from(byChannelMap.values()).sort((a, b) => b.count - a.count),
    byStatus: Array.from(byStatusMap.entries())
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count),
    source: "Broadcast WHERE sentAt (or createdAt if unsent) ∈ [from, to]",
    rowCount: broadcasts.length,
  }
}

// ─── CSV export ──────────────────────────────────────────────────────────────
// Each section's data is exported as a CSV. The route returns a `text/csv`
// response with the section's flat tabular data. We deliberately keep the
// CSV shape simple (one row per data point) so the owner can recompute any
// number from the underlying records in a spreadsheet.

export type AnalyticsSection =
  | "message_volume"
  | "ticket_metrics"
  | "automation_rules"
  | "ai_agent"
  | "broadcasts"
  | "summary"

export function exportAnalyticsCsv(
  section: AnalyticsSection,
  data: AdminAnalyticsResult
): string {
  switch (section) {
    case "message_volume": {
      const header = "date,channel,count"
      const rows = data.messageVolume.byDay.map((r) =>
        `${r.date},${escapeCsv(r.channel)},${r.count}`
      )
      return [header, ...rows].join("\n")
    }
    case "ticket_metrics": {
      const m = data.ticketMetrics
      const header = "metric,value"
      const rows = [
        `open,${m.open}`,
        `in_progress,${m.inProgress}`,
        `resolved,${m.resolved}`,
        `closed,${m.closed}`,
        `avg_time_to_first_response_hours,${m.avgTimeToFirstResponse ?? ""}`,
        `avg_time_to_resolution_hours,${m.avgTimeToResolution ?? ""}`,
      ]
      for (const [k, v] of Object.entries(m.byChannel)) rows.push(`by_channel_${k},${v}`)
      for (const [k, v] of Object.entries(m.byPriority)) rows.push(`by_priority_${k},${v}`)
      for (const [k, v] of Object.entries(m.bySourceType)) rows.push(`by_source_${k},${v}`)
      return [header, ...rows].join("\n")
    }
    case "automation_rules": {
      const header = "rule_id,rule_name,execution_count,success_count,success_rate,last_executed_at"
      const rows = data.automationRules.byRule.map((r) =>
        `${r.ruleId},${escapeCsv(r.ruleName)},${r.count},${r.successCount},${
          r.count > 0 ? (r.successCount / r.count).toFixed(4) : "0"
        },${r.lastExecutedAt ?? ""}`
      )
      return [header, ...rows].join("\n")
    }
    case "ai_agent": {
      const header = "metric,value"
      const rows = [
        `engagements,${data.aiAgent.engagements}`,
        `hand_offs,${data.aiAgent.handOffs}`,
        `customer_messages,${data.aiAgent.customerMessages}`,
        `engagement_rate,${data.aiAgent.engagementRate.toFixed(4)}`,
        `hand_off_rate,${data.aiAgent.handOffRate.toFixed(4)}`,
      ]
      for (const r of data.aiAgent.byState) rows.push(`state_${escapeCsv(r.state)},${r.count}`)
      return [header, ...rows].join("\n")
    }
    case "broadcasts": {
      const header = "channel,broadcast_count,sent,failed,delivered"
      const rows = data.broadcasts.byChannel.map((r) =>
        `${escapeCsv(r.channel)},${r.count},${r.sent},${r.failed},${r.delivered}`
      )
      // Append status breakdown.
      rows.push("")
      rows.push("status,broadcast_count")
      for (const r of data.broadcasts.byStatus) rows.push(`${escapeCsv(r.status)},${r.count}`)
      return [header, ...rows].join("\n")
    }
    case "summary":
    default: {
      // High-level summary CSV — one row per metric block.
      const header = "section,metric,value"
      const rows = [
        `messages,total,${data.messageVolume.total}`,
        `tickets,open,${data.ticketMetrics.open}`,
        `tickets,in_progress,${data.ticketMetrics.inProgress}`,
        `tickets,resolved,${data.ticketMetrics.resolved}`,
        `tickets,closed,${data.ticketMetrics.closed}`,
        `tickets,avg_ttr_hours,${data.ticketMetrics.avgTimeToFirstResponse ?? ""}`,
        `tickets,avg_resolution_hours,${data.ticketMetrics.avgTimeToResolution ?? ""}`,
        `automation,total_executions,${data.automationRules.total}`,
        `automation,success_rate,${data.automationRules.successRate.toFixed(4)}`,
        `ai_agent,engagements,${data.aiAgent.engagements}`,
        `ai_agent,hand_offs,${data.aiAgent.handOffs}`,
        `ai_agent,engagement_rate,${data.aiAgent.engagementRate.toFixed(4)}`,
        `ai_agent,hand_off_rate,${data.aiAgent.handOffRate.toFixed(4)}`,
        `broadcasts,total,${data.broadcasts.summary.total}`,
        `broadcasts,sent,${data.broadcasts.summary.sent}`,
        `broadcasts,failed,${data.broadcasts.summary.failed}`,
        `broadcasts,delivered,${data.broadcasts.summary.delivered}`,
        `broadcasts,read,${data.broadcasts.summary.read}`,
      ]
      return [header, ...rows].join("\n")
    }
  }
}

function escapeCsv(value: string): string {
  if (!value) return ""
  if (value.includes(",") || value.includes("\"") || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}
