import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service"
import {
  detectProblemsByInterval,
  detectAllProblems,
  countProactiveAlertsSentToday,
  recordProactiveAlert,
  type R7Problem,
} from "@/lib/r7-assistant/proactive-detector"
import { routeAllProblems, formatRoutingConfirmation } from "@/lib/r7-assistant/orchestrator"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/cron/r7-proactive-check?secret=...
// POST /api/v1/cron/r7-proactive-check?secret=...
//
// Runs every 15 minutes (external scheduler). For each tenant with
// AiEmployeeRoleConfig { roleId: "R7", isActive: true }:
//   1. Call detectProblemsByInterval(tenantId) — runs only detectors whose
//      interval has elapsed (stock/khaata/staff every 15 min, revenue/refund/
//      review/aggregator/cashflow hourly, compliance/churn/festival/expiry
//      daily).
//   2. If problems found + alerts sent today < 3:
//      - Send the top 3 as WhatsApp alerts to Tenant.ownerPhone.
//      - Each alert is a sendRichResponse with the alert text + action button.
//      - Write an AiActionLog row (eventType="proactive_alert", roleId="R7").
//   3. If problems found + alerts sent today >= 3:
//      - Add the problems to the next daily briefing (store as an AiActionLog
//        with actionType="pending_in_briefing" — the briefing generator
//        reads these + includes them).
//   4. For each problem with targetRoleId !== null:
//      - Publish an event to the AI Employee event bus.
//      - The target AI Employee (R1-R6) picks up the event in its next tick.
//      - Send a routing confirmation to the owner.
// - Return: { tenantsProcessed, problemsDetected, alertsSent, eventsPublished }.
//
// Auth: ?secret=R7_CRON_SECRET env var (required — 401 if missing or wrong).
// Phase 3 Do Not #1: max 3 proactive alerts per day per tenant.

const ALERTS_PER_TICK = 3 // send at most 3 alerts per cron tick

async function runCron(useAllDetectors: boolean = false) {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R7", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true, ownerPhone: true },
  })

  // Closed-loop fix: re-register the cross-role event subscriptions on EVERY
  // cron invocation. The event bus is an in-process EventEmitter — subscriptions
  // are lost on serverless cold-starts. R7's orchestrator emits
  // `churn.risk` (R7→R5 winback) + `campaign.proposed` (R7→R5 festival campaign)
  // when it detects these problems. If R5's subscribers aren't registered,
  // the events are lost + R5 never creates the winback/festival campaign
  // proposals. R5's daily-tick cron already does this, but the r7-proactive-check
  // runs more frequently (every 15 min) + can detect festivals/churn between
  // daily ticks. So we register here too.
  try {
    const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
    initializeCrossRoleSubscriptions()
  } catch {}
  try {
    const { initializeR5EventSubscriptions } = await import("@/lib/r5-marketer/event-subscriptions")
    initializeR5EventSubscriptions()
  } catch {}
  try {
    const { initializeR4EventSubscriptions } = await import("@/lib/r4-inventory/event-subscriptions")
    initializeR4EventSubscriptions()
  } catch {}

  let totals = {
    tenantsProcessed: 0,
    problemsDetected: 0,
    alertsSent: 0,
    eventsPublished: 0,
    alertsSkippedRateLimit: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // Detect problems
      const problems = useAllDetectors
        ? await detectAllProblems(tenant.id)
        : await detectProblemsByInterval(tenant.id)

      // Phase 5 deep validation: filter out suppressed proposals (low approval rate)
      const filteredProblems: typeof problems = []
      for (const problem of problems) {
        try {
          const { shouldSuppressProposal } = await import("@/lib/r7-assistant/learning-service")
          const suppress = await shouldSuppressProposal(tenant.id, problem.type)
          if (suppress.suppress) {
            // Log the suppression
            await db.aiActionLog.create({
              data: {
                tenantId: tenant.id,
                roleId: "R7",
                actionType: "proposal_suppressed",
                behaviorMode: "predictive",
                reasoningTrace: JSON.stringify({ problemType: problem.type, reason: suppress.reason }),
                result: `Suppressed: ${problem.alertText}`,
                duration: 0,
              },
            }).catch(() => {})
            continue
          }
        } catch {}
        filteredProblems.push(problem)
      }

      result.problemsDetected = filteredProblems.length
      totals.problemsDetected += filteredProblems.length
      totals.tenantsProcessed++

      if (filteredProblems.length === 0) {
        tenantResults.push(result)
        continue
      }

      // Phase 5 deep validation: send staff shift reminders (every tick — the
      // function has its own 7 AM-9 PM IST + idempotency checks)
      try {
        const { sendShiftReminders } = await import("@/lib/r7-assistant/staff-coordinator")
        await sendShiftReminders(tenant.id)
      } catch {}

      // Route problems to other AI Employees (publish events to the bus)
      const routingResults = await routeAllProblems(filteredProblems, tenant.id)
      const published = routingResults.filter((r) => r.published).length
      result.eventsPublished = published
      totals.eventsPublished += published

      // Phase 6 deep validation: use A/B testing for max alerts per day
      let maxAlertsPerDay = 3
      try {
        const { getMaxAlertsPerDay } = await import("@/lib/r7-assistant/ab-testing")
        maxAlertsPerDay = await getMaxAlertsPerDay(tenant.id)
      } catch {}

      // Send alerts (rate-limited to maxAlertsPerDay per tenant)
      const alertsSentToday = await countProactiveAlertsSentToday(tenant.id)
      const remaining = Math.max(0, maxAlertsPerDay - alertsSentToday)
      const alertsToSend = filteredProblems.slice(0, Math.min(ALERTS_PER_TICK, remaining))

      if (remaining === 0) {
        // Rate limit hit — add the problems to the next daily briefing
        result.alertsSkippedRateLimit = filteredProblems.length
        totals.alertsSkippedRateLimit += filteredProblems.length
        // Mark as pending in briefing
        for (const problem of filteredProblems) {
          await db.aiActionLog.create({
            data: {
              tenantId: tenant.id,
              roleId: "R7",
              actionType: "pending_in_briefing",
              behaviorMode: "predictive",
              authorityTier: "notify_only",
              reasoningTrace: JSON.stringify({
                problemType: problem.type,
                severity: problem.severity,
                alertText: problem.alertText,
                itemType: problem.type, // Phase 5 deep validation: record itemType for learning
              }),
              result: `Pending in next briefing: ${problem.alertText}`,
              duration: 0,
            },
          }).catch(() => {})
        }
      } else if (tenant.ownerPhone) {
        // Send the alerts via WhatsApp
        let sent = 0
        for (const problem of alertsToSend) {
          try {
            // Find the routing result for this problem (for the confirmation message)
            const routing = routingResults.find((r) => r.problem === problem)
            const routingMsg = routing
              ? formatRoutingConfirmation(problem, routing.published, routing.reason)
              : ""

            // Compose the alert message + routing confirmation
            const fullMessage = `${problem.message}${routingMsg ? `\n\n${routingMsg}` : ""}`

            // Send as a rich response with the action button (if WhatsApp supports it)
            try {
              await sendRichResponse(
                tenant.ownerPhone,
                {
                  text: fullMessage,
                  rich: [{
                    type: "buttons",
                    title: "Action",
                    buttons: [problem.actionButton, { label: "Ignore", action: "r7_action:ignore" }],
                  }],
                },
                tenant.id,
              )
            } catch (richErr: any) {
              // Fallback: send as a plain text message (action buttons are
              // not always supported — e.g. in dev mode)
              console.warn(`[r7-proactive-check] sendRichResponse failed, falling back to sendMessage:`, richErr?.message || richErr)
              await sendMessage(tenant.ownerPhone, `${fullMessage}\n\nReply "${problem.actionButton.action}" or "r7_action:ignore" to take action.`)
            }

            // Record the alert (for rate limiting)
            await recordProactiveAlert(tenant.id, problem)
            sent++
          } catch (err: any) {
            console.error(`[r7-proactive-check] alert send failed for tenant ${tenant.id}:`, err?.message || err)
          }
        }
        result.alertsSent = sent
        totals.alertsSent += sent
      } else {
        result.alertsSkippedNoOwnerPhone = true
      }
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r7-proactive-check] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R7_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R7_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  // GET supports an ?all=true param to run all detectors (used by tests +
  // the daily deep check)
  const all = req.nextUrl.searchParams.get("all") === "true"
  return runCron(all)
}

export async function POST(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R7_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R7_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  const all = req.nextUrl.searchParams.get("all") === "true"
  return runCron(all)
}
