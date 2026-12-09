import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { checkScheduledJobs } from "@/lib/scheduler"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── POST /api/v1/scheduler ────────────────────────────────────────────────
// Manually trigger one or more scheduler actions for the authenticated tenant.
// In production this would be a Vercel Cron hitting this endpoint every ~5 min
// with no body — but for v1 we expose it as an authenticated manual trigger so
// the owner can hit "Run proactive cycle now" from the dashboard.
//
// Body:
//   { triggers: ["check_reminders", "generate_insights", "auto_execute_tier0",
//                "daily_checklist"] }
// Optional:
//   { runAllDue: true } — also run checkScheduledJobs() to process any
//   ScheduledJob rows whose nextRunAt has passed. Useful when the owner wants
//   to manually drain the queue.
//
// Triggers are NOT mutually exclusive — multiple can be specified in one call.
const triggerSchema = z.object({
  triggers: z.array(
    z.enum([
      "check_reminders",
      "generate_insights",
      "auto_execute_tier0",
      "daily_checklist",
    ])
  ).min(1).default(["check_reminders"]),
  runAllDue: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({ triggers: ["check_reminders"] }))
  const parsed = triggerSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result: Record<string, unknown> = {}

  // ─── Individual triggers (mirror /api/v1/proactive/run but scheduler-flavored)
  for (const trigger of parsed.data.triggers) {
    try {
      if (trigger === "check_reminders") {
        const { checkAndDispatchReminders, executeReminderDispatches } = await import("@/lib/reminder-engine")
        const checked = await checkAndDispatchReminders(ctx.tenant.id)
        const sent = await executeReminderDispatches(ctx.tenant.id)
        result[trigger] = {
          checked: checked.checked,
          created: checked.created,
          sent: sent.sent,
          failed: sent.failed,
        }
      } else if (trigger === "generate_insights") {
        const { generateDailyInsight } = await import("@/lib/proactive-ai")
        const insight = await generateDailyInsight(ctx.tenant.id)
        result[trigger] = { reportId: insight.reportId, period: insight.period }
      } else if (trigger === "auto_execute_tier0") {
        const { autoExecuteTier0 } = await import("@/lib/approval-workflow")
        result[trigger] = await autoExecuteTier0(ctx.tenant.id)
      } else if (trigger === "daily_checklist") {
        result[trigger] = await seedTodayChecklist(ctx.tenant.id)
      }
    } catch (e: any) {
      result[trigger] = { error: e?.message || String(e) }
    }
  }

  // ─── Drain any due ScheduledJob rows for this tenant (optional) ─────────
  if (parsed.data.runAllDue) {
    try {
      result.scheduledJobs = await checkScheduledJobs({ tenantId: ctx.tenant.id })
    } catch (e: any) {
      result.scheduledJobs = { error: e?.message || String(e) }
    }
  }

  // Log overall run as an OwnerCommand so it shows in the command history.
  await db.ownerCommand.create({
    data: {
      tenantId: ctx.tenant.id,
      rawCommand: `run scheduler: ${parsed.data.triggers.join(", ")}${parsed.data.runAllDue ? " + all due jobs" : ""}`,
      parsedIntent: "scheduler_run",
      parsedParams: JSON.stringify({ triggers: parsed.data.triggers, runAllDue: parsed.data.runAllDue }),
      status: "completed",
      result: JSON.stringify(result),
    },
  }).catch(() => {})

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "scheduler_manual_run",
      triggers: parsed.data.triggers,
      runAllDue: parsed.data.runAllDue,
    },
  }).catch(() => {})

  return json({ result })
}

// ─── GET /api/v1/scheduler?cron=1 ─────────────────────────────────────────
// Phase F1 gap-fix C1: cron-triggered AI Employee ticks.
// Vercel Cron hits this endpoint every 5 min. The `cron=1` query param
// bypasses auth (the cron has no session cookie). A shared secret
// (AI_EMPLOYEE_CRON_SECRET env var) can optionally be checked.
// This calls runScheduledTicks() from ai-employee-scheduler.ts.
//
// ─── ASSET cron triggers ────────────────────────────────────────────────
// The ASSET ordering flow has its own set of cron jobs. Each is triggered by
// a distinct `?cron=asset-*` query param so they can be scheduled at
// different cadences by the external cron runner (e.g. Vercel Cron, systemd
// timers). All ASSET crons share the optional shared-secret check above.
export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const cronParam = url.searchParams.get("cron") || ""
  const isCron = cronParam === "1" || cronParam.startsWith("asset-")

  // Phase F1 gap-fix C1: cron bypass for AI Employee ticks + ASSET cron jobs
  if (isCron) {
    // Optional secret check (if AI_EMPLOYEE_CRON_SECRET is set)
    const secret = process.env.AI_EMPLOYEE_CRON_SECRET
    if (secret) {
      const provided = url.searchParams.get("secret") || req.headers.get("X-Cron-Secret")
      if (provided !== secret) {
        return errorResponse("Invalid cron secret", 403)
      }
    }

    // ─── ASSET cron dispatch ───────────────────────────────────────────────
    // Each ?cron=asset-* value maps to a single ASSET service function. We
    // wrap each call in try/catch and return a single JSON envelope with the
    // per-job result so the cron runner can log success/failure per job.
    if (cronParam !== "1") {
      const result: Record<string, unknown> = {}
      try {
        if (cronParam === "asset-auto-reject") {
          const { autoRejectIfTimedOut } = await import("@/lib/order-service")
          result[cronParam] = await autoRejectIfTimedOut()
        } else if (cronParam === "asset-release-stock") {
          const { releaseStockForFailedOrders } = await import("@/lib/order-service")
          result[cronParam] = await releaseStockForFailedOrders()
        } else if (cronParam === "asset-mark-completed") {
          const { markOldDeliveredOrdersCompleted } = await import("@/lib/order-service")
          result[cronParam] = await markOldDeliveredOrdersCompleted()
        } else if (cronParam === "asset-poll-payments") {
          const { pollRazorpayForPendingPayments } = await import("@/lib/order-service")
          result[cronParam] = await pollRazorpayForPendingPayments()
        } else if (cronParam === "asset-settlement") {
          const { runDailySettlement } = await import("@/lib/settlement-service")
          result[cronParam] = await runDailySettlement()
        } else if (cronParam === "asset-abandoned-carts") {
          const { markStaleCartsAsAbandoned } = await import("@/lib/abandoned-cart-service")
          result[cronParam] = await markStaleCartsAsAbandoned()
        } else if (cronParam === "asset-recovery") {
          const { scheduleRecoveryMessages } = await import("@/lib/abandoned-cart-service")
          result[cronParam] = await scheduleRecoveryMessages()
        } else if (cronParam === "asset-grievance-escalate") {
          const { autoEscalateGrievances } = await import("@/lib/grievance-service")
          result[cronParam] = await autoEscalateGrievances()
        } else if (cronParam === "asset-sla-flags") {
          const { updateSlaBreachFlags } = await import("@/lib/grievance-service")
          result[cronParam] = await updateSlaBreachFlags()
        } else if (cronParam === "asset-review-prompt") {
          const { autoSendReviewPrompt } = await import("@/lib/reviews-service")
          result[cronParam] = await autoSendReviewPrompt()
        } else {
          return errorResponse(`Unknown ASSET cron trigger: ${cronParam}`, 404)
        }
      } catch (e: any) {
        console.error(`[scheduler/cron] ${cronParam} failed:`, e?.message)
        result[cronParam] = { error: e?.message || String(e) }
      }
      return json({
        ok: true,
        cron: cronParam,
        result,
        timestamp: new Date().toISOString(),
      })
    }

    // cron=1 — AI Employee ticks (existing path, unchanged)
    // Run AI Employee scheduled ticks for all active tenants
    try {
      const { runScheduledTicks } = await import("@/lib/ai-employee-scheduler")
      const tickResult = await runScheduledTicks()

      // Phase F6: Also run threshold + anomaly trigger checks for all active tenants
      try {
        const { runAllTriggerChecks } = await import("@/lib/ai-employee/triggers")
        const activeTenants = await db.tenant.findMany({
          where: { status: "active", aiRoleConfigs: { some: { isActive: true } } },
          select: { id: true },
        })
        const triggerResults = []
        for (const tenant of activeTenants) {
          try {
            const result = await runAllTriggerChecks(tenant.id)
            triggerResults.push({ tenantId: tenant.id, ...result })
          } catch {
            // best-effort
          }
        }
        // Attach trigger results to the response
        ;(tickResult as any).triggerChecks = triggerResults
      } catch (triggerErr: any) {
        console.warn("[scheduler/cron] Trigger checks failed:", triggerErr?.message)
      }

      // Also run any due ScheduledJob rows for all tenants
      try {
        const tenants = await db.tenant.findMany({
          where: { status: "active" },
          select: { id: true },
        })
        for (const tenant of tenants) {
          await checkScheduledJobs({ tenantId: tenant.id }).catch(() => {})
        }
      } catch {
        // best-effort
      }

      return json({
        ok: true,
        aiEmployees: tickResult,
        timestamp: new Date().toISOString(),
      })
    } catch (e: any) {
      console.error("[scheduler/cron] runScheduledTicks failed:", e?.message)
      return json({ ok: false, error: e?.message, timestamp: new Date().toISOString() }, 500)
    }
  }

  // Normal authenticated GET — list scheduled jobs for the tenant
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const jobs = await db.scheduledJob.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "asc" },
    take: 100,
  })
  const now = new Date()
  return json({
    now: now.toISOString(),
    jobs: jobs.map((j) => ({
      id: j.id,
      jobType: j.jobType,
      cronPattern: j.cronPattern,
      isActive: j.isActive,
      lastRunAt: j.lastRunAt?.toISOString() || null,
      nextRunAt: j.nextRunAt?.toISOString() || null,
      isDue: j.isActive && (!j.nextRunAt || new Date(j.nextRunAt).getTime() <= now.getTime()),
      config: j.config,
    })),
  })
}

// ─── Helper: seed today's recurring checklist items ─────────────────────────
// Mirrors the auto-seed path in GET /api/v1/ops/checklist, but callable from
// the scheduler trigger. Returns the count of items seeded.
async function seedTodayChecklist(tenantId: string): Promise<{ seeded: boolean; count: number; reason?: string }> {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  const existing = await db.dailyChecklistItem.findMany({
    where: { tenantId, date: { gte: startOfDay, lt: endOfDay } },
    select: { id: true },
    take: 1,
  })
  if (existing.length > 0) return { seeded: false, count: 0, reason: "already_seeded" }

  const recurring = await db.dailyChecklistItem.findMany({
    where: { tenantId, isRecurring: true },
    distinct: ["task"],
    orderBy: { createdAt: "asc" },
    take: 20,
  })
  if (recurring.length === 0) return { seeded: false, count: 0, reason: "no_recurring_templates" }

  await db.dailyChecklistItem.createMany({
    data: recurring.map((r) => ({
      tenantId,
      date: startOfDay,
      task: r.task,
      category: r.category,
      isCompleted: false,
      isRecurring: true,
      recurrencePattern: r.recurrencePattern,
    })),
  })
  return { seeded: true, count: recurring.length }
}
