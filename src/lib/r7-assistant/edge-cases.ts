// src/lib/r7-assistant/edge-cases.ts
//
// R7 Personal Assistant — Phase 6: Edge Case Handling.
//
// Handles the 10 edge cases from the PRD §14:
//
//   1. Owner doesn't reply to the briefing
//   2. Owner sends a message outside business hours
//   3. Owner asks something R7 doesn't know
//   4. Owner + customer send messages at the same time
//   5. Owner's phone changes
//   6. R7 detects 10 problems at once
//   7. Owner asks R7 to do something R1 should handle
//   8. GST return filed late
//   9. Owner doesn't have WhatsApp
//   10. Multiple owners (team)
//
// These are implemented as helper functions that the conversation manager +
// the cron routes call when the relevant edge case is detected.

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"

// ─── 1. Owner doesn't reply to the briefing ────────────────────────────────
//
// After 3 days of no reply (tracked via R7BriefingHistory.acknowledgedAt),
// R7 reduces briefing frequency to weekly. After 7 days, R7 sends:
// "I've been sending you daily briefings but haven't heard back. Want me
// to continue? [Yes] [Weekly] [Stop]"

export async function checkOwnerEngagement(tenantId: string): Promise<{
  status: "engaged" | "disengaged_3_days" | "disengaged_7_days"
  shouldSendCheckIn: boolean
  shouldReduceFrequency: boolean
}> {
  // Load the last 7 days of briefings
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)

  const recentBriefings = await db.r7BriefingHistory.findMany({
    where: {
      tenantId,
      briefingDate: { gte: sevenDaysAgo },
    },
    orderBy: { briefingDate: "desc" },
    select: { briefingDate: true, acknowledgedAt: true },
  }).catch(() => [])

  if (recentBriefings.length === 0) {
    return { status: "engaged", shouldSendCheckIn: false, shouldReduceFrequency: false }
  }

  // Check if any briefing in the last 3 days was acknowledged
  const last3DaysAcknowledged = recentBriefings.some(
    (b) => b.briefingDate >= threeDaysAgo && b.acknowledgedAt !== null,
  )
  // Check if any briefing in the last 7 days was acknowledged
  const last7DaysAcknowledged = recentBriefings.some(
    (b) => b.acknowledgedAt !== null,
  )

  if (!last3DaysAcknowledged && recentBriefings.length >= 3) {
    // 3 days of no reply → reduce frequency to weekly
    if (!last7DaysAcknowledged) {
      // 7 days of no reply → send the check-in message
      return {
        status: "disengaged_7_days",
        shouldSendCheckIn: true,
        shouldReduceFrequency: true,
      }
    }
    return {
      status: "disengaged_3_days",
      shouldSendCheckIn: false,
      shouldReduceFrequency: true,
    }
  }

  return { status: "engaged", shouldSendCheckIn: false, shouldReduceFrequency: false }
}

export async function sendCheckInMessage(tenantId: string): Promise<boolean> {
  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerPhone: true, name: true },
    })
    if (!tenant?.ownerPhone) return false

    await sendMessage(
      tenant.ownerPhone,
      `I've been sending you daily briefings but haven't heard back. Want me to continue?\n\nReply "yes" for daily briefings, "weekly" for weekly, or "stop" to pause.`,
    )

    // Record the check-in in AiActionLog (for idempotency — don't send again today)
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "engagement_check_in",
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        result: "Sent the 'want me to continue?' check-in message",
        duration: 0,
      },
    }).catch(() => {})
    return true
  } catch (err: any) {
    console.error("[r7-edge-cases] sendCheckInMessage failed:", err?.message || err)
    return false
  }
}

// ─── 2. Owner sends a message outside business hours ────────────────────────
//
// R7 responds immediately (no business hours restriction for the owner).
// The owner is the boss. This is a no-op — the conversation manager
// already responds immediately to all owner messages.

export function isOutsideBusinessHours(): boolean {
  // Always return false — R7 is 24/7 for the owner
  return false
}

// ─── 3. Owner asks something R7 doesn't know ──────────────────────────────
//
// R7 says "I'm not sure about that. Let me find out + get back to you."
// → R7 uses the Copilot's tool catalogue to investigate. If R7 truly
// can't answer, it adds the question to a "pending questions" list.

export function getPendingQuestionsResponse(): string {
  return `I'm not sure about that. Let me find out + get back to you. I've added this to your "Pending Questions" list in the dashboard → R7 Assistant → Action Log. I'll research it + reply within 24 hours.`
}

export async function recordPendingQuestion(
  tenantId: string,
  question: string,
): Promise<void> {
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "pending_question",
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ question: question.slice(0, 200) }),
        result: `Pending question: ${question.slice(0, 100)}`,
        duration: 0,
      },
    })
  } catch {}
}

// ─── 4. Owner + customer send messages at the same time ────────────────────
//
// WhatsApp webhook handles sequentially. Owner → R7, customer → R1. No
// conflict. This is a no-op — the whatsapp-service.ts routing already
// handles this correctly (Phase 1A: sender === Tenant.ownerPhone → R7).

// ─── 5. Owner's phone changes ──────────────────────────────────────────────
//
// The owner updates Tenant.ownerPhone in the dashboard. R7 picks up the
// new phone on the next briefing cycle (Phase 1B's cron checks
// Tenant.ownerPhone each run). This is a no-op.

// ─── 6. R7 detects 10 problems at once ──────────────────────────────────────
//
// Batch: top 3 sent as alerts immediately, rest included in the next
// briefing. Max 3 alerts per day. This is handled by the proactive cron
// (Phase 3's r7-proactive-check) which already caps at MAX_ALERTS_PER_DAY=3.

export async function batchExcessProblems(
  tenantId: string,
  problems: any[],
  alertsSent: number,
): Promise<{ immediateAlerts: any[]; batchedForBriefing: any[] }> {
  // The first 3 problems (or fewer if the daily limit is lower) are sent
  // immediately. The rest are batched into the next briefing.
  const maxAlertsPerDay = 3  // default; A/B testing may override
  const remaining = Math.max(0, maxAlertsPerDay - alertsSent)
  const immediateAlerts = problems.slice(0, remaining)

  // Store the batched problems as AiActionLog rows with actionType="pending_in_briefing"
  // (the daily briefing generator reads these + includes them)
  const batchedForBriefing = problems.slice(remaining)
  for (const problem of batchedForBriefing) {
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R7",
          actionType: "pending_in_briefing",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            problemType: problem.type,
            severity: problem.severity,
            alertText: problem.alertText,
          }),
          result: `Batched for next briefing: ${problem.alertText}`,
          duration: 0,
        },
      }).catch(() => {})
    } catch {}
  }

  return { immediateAlerts, batchedForBriefing }
}

// ─── 7. Owner asks R7 to do something R1 should handle ────────────────────
//
// R7 recognizes the intent is customer-facing → routes to R1 → R1 handles
// it → R7 confirms "Done. R1 replied to Priya."

export function isCustomerFacingIntent(message: string): boolean {
  const lower = message.toLowerCase()
  // Customer-facing keywords: "reply to {customer}", "tell {customer}",
  // "message {customer}", "respond to {customer}"
  return /\b(reply\s+to|tell|message|respond\s+to|answer)\s+[A-Z][a-z]+/.test(lower) ||
         /\b(customer|priya|rajesh|anita)\b/.test(lower) && /\b(reply|respond|answer|tell)\b/.test(lower)
}

export function getR1RoutingConfirmation(customerName: string): string {
  return `Done. R1 (Receptionist) replied to ${customerName}. They'll handle the rest of the conversation with the customer.`
}

// ─── 8. GST return filed late ──────────────────────────────────────────────
//
// Daily reminders starting 7 days before the due date. If overdue, urgent
// alert in every briefing until filed. This is handled by:
//   - Phase 3's detectComplianceDeadline (alerts 7 days before)
//   - Phase 5's checkComplianceStatus (auto-marks as "overdue" past the due date)
//   - Phase 5's formatComplianceForBriefing (includes overdue items in every briefing)

export async function getOverdueComplianceItems(tenantId: string): Promise<Array<{
  complianceType: string
  dueDate: Date
  daysOverdue: number
}>> {
  const items = await db.r7ComplianceTracker.findMany({
    where: {
      tenantId,
      status: "pending",
      dueDate: { lt: new Date() },
    },
    orderBy: { dueDate: "asc" },
  }).catch(() => [])

  const now = new Date()
  return items.map((item) => ({
    complianceType: item.complianceType,
    dueDate: item.dueDate,
    daysOverdue: Math.ceil((now.getTime() - item.dueDate.getTime()) / (24 * 60 * 60 * 1000)),
  }))
}

// ─── 9. Owner doesn't have WhatsApp ────────────────────────────────────────
//
// R7 falls back to the dashboard chat surface. The daily briefing is shown
// in the dashboard + a push notification is sent (FCM via push-service.ts).
// This is handled by the dashboard chat surface (Phase 6 Step 2) + the
// push service.

export async function sendPushNotificationIfNoWhatsApp(
  tenantId: string,
  briefingText: string,
): Promise<void> {
  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerPhone: true, name: true },
    })
    // If the owner has a WhatsApp number, no need for push (WhatsApp is primary)
    if (tenant?.ownerPhone) return

    // No WhatsApp — send a push notification
    try {
      const { sendPushNotification } = await import("../push-service")
      await sendPushNotification(tenantId, {
        title: "📊 R7 Daily Briefing",
        body: briefingText.slice(0, 100) + (briefingText.length > 100 ? "…" : ""),
        tag: "r7_briefing",
        url: "/dashboard?tab=r7-assistant",
      })
    } catch {}
  } catch (err: any) {
    console.error("[r7-edge-cases] sendPushNotificationIfNoWhatsApp failed:", err?.message || err)
  }
}

// ─── 10. Multiple owners (team) ──────────────────────────────────────────────
//
// Each teammate with role="owner" gets the briefing. R7 sends to
// Tenant.ownerPhone (primary). Teammates get a condensed version via the
// dashboard's notification panel.

export async function getTeammateOwners(tenantId: string): Promise<Array<{
  id: string
  name: string | null
  email: string
}>> {
  return db.user.findMany({
    where: { tenantId, role: "owner", isActive: true },
    select: { id: true, name: true, email: true },
  }).catch(() => [])
}
