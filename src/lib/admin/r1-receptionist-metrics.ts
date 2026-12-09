// src/lib/admin/r1-receptionist-metrics.ts
//
// R1 Receptionist — Phase 5: Metrics Service.
// Computes auto-resolution rate, escalation rate, avg response time,
// booking conversion, order conversion, proposal counts, reminders sent.

import { db } from "@/lib/db"

export interface DateRange {
  from: Date
  to: Date
}

export interface R1Metrics {
  totalConversations: number
  autoResolutionRate: number // 0-100
  escalationRate: number // 0-100
  avgResponseTimeMs: number
  bookingConversionRate: number // 0-100
  orderConversionRate: number // 0-100
  csatScore: number | null // 0-5 (Phase 6)
  totalRemindersSent: number
  totalProposals: number
  proposalsApproved: number
  proposalsRejected: number
  proposalsAutoExecuted: number
}

// ─── CSAT ────────────────────────────────────────────────────────────────────
async function getCsat(tenantId: string, range: DateRange): Promise<number | null> {
  const surveys = await db.csatSurvey.findMany({
    where: { tenantId, sentAt: { gte: range.from, lte: range.to }, rating: { gt: 0 } },
    select: { rating: true },
  })
  if (surveys.length === 0) return null
  return surveys.reduce((sum, s) => sum + s.rating, 0) / surveys.length
}

export async function getR1Metrics(tenantId: string, range: DateRange): Promise<R1Metrics> {
  const [
    totalConversations,
    escalations,
    avgResponseMs,
    bookingIntents,
    bookedAppointments,
    orderIntents,
    placedOrders,
    remindersSent,
    proposals,
  ] = await Promise.all([
    db.conversation.count({
      where: { tenantId, channel: "whatsapp", startedAt: { gte: range.from, lte: range.to } },
    }),
    db.aiEscalationLog.count({
      where: { tenantId, createdAt: { gte: range.from, lte: range.to } },
    }),
    (async () => {
      const result = await db.message.aggregate({
        where: {
          conversation: { tenantId, channel: "whatsapp" },
          role: "assistant",
          createdAt: { gte: range.from, lte: range.to },
          responseMs: { gt: 0 },
        },
        _avg: { responseMs: true },
      })
      return result._avg?.responseMs || 0
    })(),
    db.conversationState.count({
      where: { tenantId, lastIntent: "booking", updatedAt: { gte: range.from, lte: range.to } },
    }),
    db.salonAppointment.count({
      where: {
        tenantId,
        source: "ai_whatsapp",
        createdAt: { gte: range.from, lte: range.to },
        status: { in: ["booked", "confirmed", "checked_in", "in_service", "completed"] },
      },
    }),
    db.conversationState.count({
      where: { tenantId, lastIntent: "order", updatedAt: { gte: range.from, lte: range.to } },
    }),
    db.marketplaceOrder.count({
      where: {
        tenantId,
        placedAt: { gte: range.from, lte: range.to },
        idempotencyKey: { startsWith: "r1-order-" },
      },
    }),
    db.aiReminderLog.count({
      where: { tenantId, sentAt: { gte: range.from, lte: range.to }, status: "sent" },
    }),
    (async () => {
      const [total, approved, rejected, autoExecuted] = await Promise.all([
        db.aiActionProposal.count({
          where: { tenantId, roleId: "R1", createdAt: { gte: range.from, lte: range.to } },
        }),
        db.aiActionProposal.count({
          where: { tenantId, roleId: "R1", status: "approved", createdAt: { gte: range.from, lte: range.to } },
        }),
        db.aiActionProposal.count({
          where: { tenantId, roleId: "R1", status: "rejected", createdAt: { gte: range.from, lte: range.to } },
        }),
        db.aiActionProposal.count({
          where: { tenantId, roleId: "R1", status: "executed", createdAt: { gte: range.from, lte: range.to } },
        }),
      ])
      return { total, approved, rejected, autoExecuted }
    })(),
  ])

  const autoResolved = totalConversations - escalations
  const autoResolutionRate = totalConversations > 0 ? (autoResolved / totalConversations) * 100 : 0
  const escalationRate = totalConversations > 0 ? (escalations / totalConversations) * 100 : 0
  const bookingConversionRate = bookingIntents > 0 ? (bookedAppointments / bookingIntents) * 100 : 0
  const orderConversionRate = orderIntents > 0 ? (placedOrders / orderIntents) * 100 : 0

  return {
    totalConversations,
    autoResolutionRate,
    escalationRate,
    avgResponseTimeMs: avgResponseMs,
    bookingConversionRate,
    orderConversionRate,
    csatScore: await getCsat(tenantId, range),
    totalRemindersSent: remindersSent,
    totalProposals: proposals.total,
    proposalsApproved: proposals.approved,
    proposalsRejected: proposals.rejected,
    proposalsAutoExecuted: proposals.autoExecuted,
  }
}
