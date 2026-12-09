// src/lib/r7-assistant/orchestrator.ts
//
// R7 Personal Assistant — Phase 3: Multi-Agent Orchestrator.
//
// Routes detected problems (from the proactive-detector) to other AI
// Employees (R1-R6) via the existing `ai-employee-event-bus.ts`.
//
// Phase 3 Do Not #3: "Do NOT route problems to AI Employees that are not
// active. Check AiEmployeeRoleConfig.isActive for the target role before
// publishing an event. If the target role is not active, R7 handles the
// problem itself (includes it in the briefing + creates a proposal)."
//
// Phase 3 Do Not #4: "Do NOT break the existing AI Employee event bus. R7
// publishes events using the existing publishEvent function from
// ai-employee-event-bus.ts. The event types (stock.critical, churn.risk,
// etc.) must match what the other AI Employees are already subscribing to
// (from Phase F5)."
//
// The event bus uses an EventTopic type that's a fixed union. To stay
// compatible, R7 maps its R7ProblemType to the closest matching EventTopic:
//
//   stock_out → stock.critical
//   khaata_overdue → payment.failed (closest: khaata is overdue payment)
//   customer_churn → sentiment.trend_down
//   festival_opportunity → campaign.proposed
//   negative_review → complaint.logged
//   refund_spike → anomaly.detected
//   expiry_alert → stock.low
//   compliance_deadline → po.drafted (closest: back-office drafting)
//
// Problems R7 handles itself (revenue_anomaly, staff_no_show,
// aggregator_dispute, cash_flow_negative) don't get published — they're
// just included in the next briefing + alert.

import { db } from "@/lib/db"
import { eventBus, type EventTopic } from "../ai-employee-event-bus"
import type { R7Problem, R7ProblemType } from "./proactive-detector"

// ─── Event routing map (Step 3.2) ─────────────────────────────────────────────
// Maps R7's problem types to the existing event bus topics + the target role
// that should receive the event.

const PROBLEM_TO_EVENT_TOPIC: Record<R7ProblemType, EventTopic | null> = {
  stock_out: "stock.critical",
  khaata_overdue: "payment.failed", // closest match: payment overdue
  customer_churn: "churn.risk", // Phase 3 deep validation: was sentiment.trend_down (wrong — that pauses campaigns instead of creating a winback)
  festival_opportunity: "campaign.proposed",
  negative_review: "complaint.logged",
  refund_spike: "anomaly.detected",
  expiry_alert: "stock.low",
  compliance_deadline: "po.drafted", // closest match: back-office drafting

  // R7 handles these itself — no event published
  revenue_anomaly: null,
  staff_no_show: null,
  aggregator_dispute: null,
  cash_flow_negative: null,
}

// Display names for the AI Employees (used in the owner confirmation message)
const ROLE_DISPLAY_NAMES: Record<string, string> = {
  R1: "Receptionist",
  R2: "Salesperson",
  R3: "Customer Service",
  R4: "Inventory Manager",
  R5: "Marketer",
  R6: "Back-Office",
  R7: "Personal Assistant",
}

// ─── routeToAIEmployee (Step 3.1) ────────────────────────────────────────────
//
// Publishes an event to the AI Employee event bus for the target role.
// Phase 3 Do Not #3: skips if the target role is not active.
// Phase 3 Do Not #4: uses the existing eventBus.emit() with a known topic.

export async function routeToAIEmployee(
  problem: R7Problem,
  tenantId: string,
): Promise<{ published: boolean; topic: EventTopic | null; reason?: string }> {
  // If the problem doesn't have a target role, R7 handles it itself
  if (!problem.targetRoleId) {
    return { published: false, topic: null, reason: "R7 handles itself (no target role)" }
  }

  // Phase 3 Do Not #3: check the target role is active before publishing
  const targetActive = await isRoleActive(tenantId, problem.targetRoleId)
  if (!targetActive) {
    return { published: false, topic: null, reason: `Target role ${problem.targetRoleId} is not active` }
  }

  // Map the problem type to an existing event bus topic
  const topic = PROBLEM_TO_EVENT_TOPIC[problem.type]
  if (!topic) {
    return { published: false, topic: null, reason: "No event topic mapping for this problem type" }
  }

  // Publish the event
  try {
    await eventBus.emit(topic, {
      tenantId,
      roleId: "R7",
      data: {
        problemType: problem.type,
        sourceRoleId: "R7",
        targetRoleId: problem.targetRoleId,
        ...problem.eventPayload,
      },
    })
    return { published: true, topic }
  } catch (err: any) {
    console.error(`[r7-orchestrator] routeToAIEmployee failed for ${problem.type}:`, err?.message || err)
    return { published: false, topic, reason: String(err?.message || err).slice(0, 100) }
  }
}

// ─── routeAllProblems — convenience: route an array of problems ─────────────
//
// Returns the routing results so the cron can include them in the response
// + the owner can see "Notified R4 about stock shortage" confirmations.

export async function routeAllProblems(
  problems: R7Problem[],
  tenantId: string,
): Promise<Array<{ problem: R7Problem; published: boolean; topic: EventTopic | null; reason?: string }>> {
  const results: Array<{ problem: R7Problem; published: boolean; topic: EventTopic | null; reason?: string }> = []
  for (const problem of problems) {
    const result = await routeToAIEmployee(problem, tenantId)
    results.push({ problem, ...result })
  }
  return results
}

// ─── formatRoutingConfirmation — owner-facing message after routing ────────
//
// Step 4.3: "When R7 routes a problem to another AI Employee (e.g. stock_out
// → R4), R7 confirms to the owner: '✅ I've notified R4 (Inventory Manager)
// about the stock shortage. R4 will generate a reorder proposal — you'll
// see it in the Pending Proposals panel.'"

export function formatRoutingConfirmation(
  problem: R7Problem,
  published: boolean,
  reason?: string,
): string {
  if (!published) {
    // Either R7 handled it itself or the target role is not active
    if (!problem.targetRoleId) {
      return `✅ I've logged this in your next briefing. (R7 handles ${problemTypeLabel(problem.type)} directly — no other AI Employee needs to act.)`
    }
    return `⚠️ I couldn't notify ${problem.targetRoleId} (${ROLE_DISPLAY_NAMES[problem.targetRoleId] || "the AI Employee"}) — they're not active. I've added this to your next briefing instead. Reason: ${reason || "unknown"}`
  }

  const roleLabel = ROLE_DISPLAY_NAMES[problem.targetRoleId!] || problem.targetRoleId
  const actionHint = getActionHint(problem.type)
  return `✅ I've notified ${problem.targetRoleId} (${roleLabel}) about the ${problemTypeLabel(problem.type)}.\n   ${actionHint}`
}

function problemTypeLabel(type: R7ProblemType): string {
  const labels: Record<R7ProblemType, string> = {
    stock_out: "stock shortage",
    khaata_overdue: "overdue khaata",
    revenue_anomaly: "revenue anomaly",
    refund_spike: "refund spike",
    compliance_deadline: "compliance deadline",
    customer_churn: "churn risk",
    festival_opportunity: "festival opportunity",
    staff_no_show: "staff no-show risk",
    negative_review: "negative review",
    aggregator_dispute: "aggregator dispute",
    expiry_alert: "expiring stock",
    cash_flow_negative: "cash flow forecast",
  }
  return labels[type] || type
}

function getActionHint(type: R7ProblemType): string {
  const hints: Record<R7ProblemType, string> = {
    stock_out: "R4 will generate a reorder proposal — you'll see it in the Pending Proposals panel.",
    khaata_overdue: "R1 will send a settlement reminder to the customer via WhatsApp.",
    customer_churn: "R2 will generate a winback broadcast proposal for your review.",
    festival_opportunity: "R5 will draft a festival campaign proposal for your review.",
    negative_review: "R3 will create a ticket + draft a response for your review.",
    refund_spike: "R3 will investigate + create a summary in the Customer Support tab.",
    expiry_alert: "R4 will generate a discount proposal to clear the expiring stock.",
    compliance_deadline: "R6 will pre-fill the compliance form (GST, TDS, etc.) for your review.",
    revenue_anomaly: "I'll include this in your next briefing + investigate the cause.",
    staff_no_show: "I'll send a WhatsApp reminder to the staff member.",
    aggregator_dispute: "I'll draft a dispute filing for your review.",
    cash_flow_negative: "I'll send khaata reminders to collect pending dues.",
  }
  return hints[type] || "I'll handle this in your next briefing."
}

// ─── isRoleActive — checks AiEmployeeRoleConfig.isActive for a role ────────

export async function isRoleActive(tenantId: string, roleId: string): Promise<boolean> {
  // R7 is always "active" for the purposes of routing (the cron only runs
  // for tenants with R7 active, so if we're here, R7 is active)
  if (roleId === "R7") return true

  try {
    const config = await db.aiEmployeeRoleConfig.findUnique({
      where: { tenantId_roleId: { tenantId, roleId } },
      select: { isActive: true },
    })
    return config?.isActive ?? false
  } catch {
    return false
  }
}

// ─── Cross-vertical anomaly detection (Step 3.3) ────────────────────────────
//
// Per Phase 3 Step 3.3: "Replace the salon-only detectAnomalies function from
// ai-employee-predictive.ts with a cross-vertical version that uses
// UniversalInvoice + UniversalPayment (cross-vertical) instead of
// salon-specific tables."
//
// The existing detectAnomalies (salon-only) is kept for backward
// compatibility; the cross-vertical version is used by R7.

export interface CrossVerticalAnomaly {
  type: "revenue_drop" | "refund_spike" | "payment_failure_spike" | "unusual_volume" | "cash_digital_shift"
  description: string
  severity: "info" | "warning" | "alert"
  data: Record<string, any>
  recommendation: string
}

export async function detectAnomaliesCrossVertical(
  tenantId: string,
  _businessType?: string,
): Promise<CrossVerticalAnomaly[]> {
  const anomalies: CrossVerticalAnomaly[] = []
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

  try {
    // Load cross-vertical data
    const [invoices, payments] = await Promise.all([
      db.universalInvoice.findMany({
        where: { tenantId, issuedAt: { gte: thirtyDaysAgo } },
        select: { issuedAt: true, grandTotal: true, status: true, paymentStatus: true },
      }).catch(() => []),
      db.universalPayment.findMany({
        where: { tenantId, paymentDate: { gte: thirtyDaysAgo } },
        select: { amount: true, method: true, paymentDate: true, status: true },
      }).catch(() => []),
    ])

    // 1. Cash vs digital split
    if (payments.length > 0) {
      const cashTotal = payments.filter((p) => p.method === "cash").reduce((s, p) => s + p.amount, 0)
      const digitalTotal = payments.filter((p) => p.method !== "cash").reduce((s, p) => s + p.amount, 0)
      const totalRevenue = cashTotal + digitalTotal
      if (totalRevenue > 0) {
        const cashPct = (cashTotal / totalRevenue) * 100
        if (cashPct > 70) {
          anomalies.push({
            type: "cash_digital_shift",
            description: `Cash payments are ${cashPct.toFixed(1)}% of total revenue (last 30 days) — unusually high.`,
            severity: "info",
            data: { cashPct, cashTotal, digitalTotal, totalRevenue },
            recommendation: "Worth a look — may indicate unrecorded digital transactions or a cash-heavy customer base.",
          })
        }
      }
    }

    // 2. Payment failure spike
    const failedPayments = payments.filter((p) => p.status === "failed")
    if (failedPayments.length >= 3) {
      const failureRate = (failedPayments.length / payments.length) * 100
      if (failureRate > 10) {
        anomalies.push({
          type: "payment_failure_spike",
          description: `${failedPayments.length} payments failed in the last 30 days (${failureRate.toFixed(1)}% failure rate).`,
          severity: "warning",
          data: { failedCount: failedPayments.length, totalPayments: payments.length, failureRate },
          recommendation: "Check if a payment gateway is having issues, or if specific customers are repeatedly failing.",
        })
      }
    }

    // 3. Refund spike
    const refunded = payments.filter((p) => p.status === "refunded")
    if (refunded.length >= 3) {
      const refundRate = (refunded.length / payments.length) * 100
      if (refundRate > 5) {
        anomalies.push({
          type: "refund_spike",
          description: `${refunded.length} refunds in the last 30 days (${refundRate.toFixed(1)}% refund rate) — higher than usual.`,
          severity: "warning",
          data: { refundCount: refunded.length, totalPayments: payments.length, refundRate },
          recommendation: "Investigate the root cause — could be a product quality issue or a service-level problem.",
        })
      }
    }

    // 4. Unusual volume (same-day spike)
    if (invoices.length > 10) {
      const dailyTotals = new Map<string, number>()
      for (const inv of invoices) {
        const day = inv.issuedAt.toISOString().slice(0, 10)
        dailyTotals.set(day, (dailyTotals.get(day) || 0) + inv.grandTotal)
      }
      const totals = Array.from(dailyTotals.values())
      const avg = totals.reduce((a, b) => a + b, 0) / totals.length
      const stdDev = Math.sqrt(totals.reduce((s, v) => s + (v - avg) ** 2, 0) / totals.length)

      for (const [day, total] of dailyTotals) {
        if (total > avg + 2 * stdDev) {
          anomalies.push({
            type: "unusual_volume",
            description: `Revenue on ${day} was ${formatINR(total)} — ${((total / avg - 1) * 100).toFixed(0)}% above normal.`,
            severity: "info",
            data: { day, total, average: avg, stdDev },
            recommendation: "Worth a look — may indicate a large order or data entry error.",
          })
        }
      }
    }

    // 5. Revenue drop (last 7 days vs previous 7 days)
    if (invoices.length > 5) {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
      const last7 = invoices.filter((i) => i.issuedAt >= sevenDaysAgo).reduce((s, i) => s + i.grandTotal, 0)
      const prev7 = invoices.filter((i) => i.issuedAt >= fourteenDaysAgo && i.issuedAt < sevenDaysAgo).reduce((s, i) => s + i.grandTotal, 0)
      if (prev7 > 0 && last7 < prev7 * 0.7) {
        const dropPct = Math.round((1 - last7 / prev7) * 100)
        anomalies.push({
          type: "revenue_drop",
          description: `Revenue dropped ${dropPct}% in the last 7 days (${formatINR(last7)}) vs the previous 7 days (${formatINR(prev7)}).`,
          severity: dropPct > 40 ? "alert" : "warning",
          data: { last7, prev7, dropPct },
          recommendation: "Investigate — possible causes: stock-out, competitor activity, weather, or a service issue.",
        })
      }
    }
  } catch (err: any) {
    console.error("[r7-orchestrator] detectAnomaliesCrossVertical failed:", err?.message || err)
  }

  return anomalies
}

// ─── formatINR helper (avoid circular import with kirana-upi in tests) ─────
// We import formatINR at the top — but to be safe with the test runner,
// we re-implement a minimal version here. (The real formatINR uses Intl
// with the en-IN locale.)
function formatINR(amount: number): string {
  if (!isFinite(amount)) return "₹0"
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
}
