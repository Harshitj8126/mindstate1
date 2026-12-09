// Scheduler — background job runner for the AI Employee vision (Prompt 05).
//
// Design:
//   - The ScheduledJob table holds one row per recurring job (per tenant).
//     Each row has a cronPattern (mostly informational for the v1 in-process
//     scheduler), a lastRunAt, a nextRunAt, and an isActive flag.
//   - checkScheduledJobs() is the single entry point. It:
//       1. Queries all ScheduledJob where isActive = true AND nextRunAt <= now
//          (or lastRunAt is null for first-run).
//       2. For each job, dispatches to the right runner based on jobType.
//       3. Updates lastRunAt = now and nextRunAt = now + interval (parsed
//          from cronPattern; default 24h).
//   - The scheduler is in-process — production would call this from a Vercel
//     Cron hitting POST /api/v1/scheduler (every ~5 min). The same code path
//     works for the manual "Run proactive cycle now" button on the dashboard.
//
// Supported jobTypes (mirrors ScheduledJob schema comment):
//   - daily_recommendation   → generateRecommendations for top 10 customers
//                             + runIndustryDailyActions (P06 industry-specific
//                             proactive actions like daily_special broadcasts,
//                             refill reminders, warranty upsells, etc.)
//   - broadcast_send         → executeBroadcast on any approved+ready broadcasts
//   - reminder_dispatch      → checkAndDispatchReminders + executeReminderDispatches
//   - report_generate        → generateDailyInsight
//                             + runIndustryWeeklyActions on Mondays (P06)
//                             + recomputeSegments + triggerSegmentActions (P07)
//   - auto_execute_tier0     → autoExecuteTier0
//   - daily_checklist        → seed today's recurring checklist items
//   - customer_recompute     → recalculateAllCustomers (P07) — weekly batch
//                             recompute of LTV/churn/segment/health for every
//                             customer. Catches drift caused by time-based
//                             rules (daysSinceVisit > 45 → at_risk) without
//                             a new orderEvent to trigger autoSegmentCustomer.
//   - campaign_step_processor→ processCampaignStepsForAllTenants (P09) — hourly
//                             sweep of every active enrollment across every
//                             tenant. Sends the WhatsApp step that is due,
//                             advances currentStep, marks enrollment as
//                             completed when the last step fires.

import { db } from "./db"
import { logEvent } from "./api-helpers"
import { checkAndDispatchReminders, executeReminderDispatches } from "./reminder-engine"
import { generateRecommendations, generateDailyInsight } from "./proactive-ai"
import { autoExecuteTier0 } from "./approval-workflow"
import { executeBroadcast } from "./broadcast-service"
import { runIndustryDailyActions, runIndustryWeeklyActions } from "./industry-proactive"
import { recalculateAllCustomers } from "./customer-scoring"
import { recomputeSegments, triggerSegmentActions } from "./segmentation-engine"
import { processCampaignStepsForAllTenants } from "./campaign-engine"

export interface SchedulerRunResult {
  checked: number        // total jobs considered
  executed: number       // jobs that ran successfully
  failed: number         // jobs that threw
  skipped: number        // jobs that were skipped (isActive=false, not due, etc.)
  perJob: Array<{ jobId: string; jobType: string; tenantId: string; status: "ok" | "failed" | "skipped"; error?: string; result?: any }>
}

// ─── Public entry point ────────────────────────────────────────────────────
// Returns a summary of what was run. Caller (cron or manual button) can log
// this however they like — typically into an OwnerCommand row.
export async function checkScheduledJobs(opts?: {
  /** Optional tenantId filter — only run jobs for this tenant (used by the
   *  manual scheduler endpoint when an owner wants to run their own jobs). */
  tenantId?: string
  /** Cap on jobs to process per call (default 50) — protects a single cron
   *  tick from running thousands of jobs in one go. */
  limit?: number
}): Promise<SchedulerRunResult> {
  const now = new Date()
  const where: any = {
    isActive: true,
    OR: [
      { nextRunAt: { lte: now } },
      { nextRunAt: null, lastRunAt: null },
    ],
  }
  if (opts?.tenantId) where.tenantId = opts.tenantId

  const dueJobs = await db.scheduledJob.findMany({
    where,
    orderBy: [{ nextRunAt: "asc" }, { lastRunAt: "asc" }],
    take: Math.max(1, Math.min(opts?.limit ?? 50, 200)),
  })

  const perJob: SchedulerRunResult["perJob"] = []
  let executed = 0
  let failed = 0
  let skipped = 0

  for (const job of dueJobs) {
    const entry: SchedulerRunResult["perJob"][number] = {
      jobId: job.id,
      jobType: job.jobType,
      tenantId: job.tenantId,
      status: "skipped",
    }
    const start = Date.now()
    try {
      const result = await runJob(job)
      entry.status = "ok"
      entry.result = result
      executed++
      // Update lastRunAt + nextRunAt based on cron pattern
      const nextRunAt = computeNextRun(job.cronPattern, now)
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { lastRunAt: now, nextRunAt },
      })
    } catch (e: any) {
      entry.status = "failed"
      entry.error = e?.message || String(e)
      failed++
      // Don't update lastRunAt on failure — that way the next cron tick retries.
      // We DO push nextRunAt forward by 5 min to avoid tight retry loops.
      const retryAt = new Date(now.getTime() + 5 * 60 * 1000)
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { nextRunAt: retryAt },
      }).catch(() => {})
    }
    entry.result = entry.result ? { ...entry.result, durationMs: Date.now() - start } : entry.result
    perJob.push(entry)
  }

  await logEvent({
    tenantId: opts?.tenantId || "system",
    eventType: "session_started",
    properties: {
      action: "scheduler_run",
      checked: dueJobs.length,
      executed,
      failed,
      skipped,
    },
  }).catch(() => {})

  return {
    checked: dueJobs.length,
    executed,
    failed,
    skipped,
    perJob,
  }
}

// ─── Job runner — dispatches by jobType ─────────────────────────────────────
// Exported (Wave 1) so tests can dispatch a single job directly without
// going through checkScheduledJobs (which iterates all due jobs for a tenant
// and updates lastRunAt/nextRunAt). Tests construct a fake job row with the
// right jobType + config + tenantId and call runJob directly to verify the
// dispatch + side effects.
export async function runJob(job: {
  id: string
  tenantId: string
  jobType: string
  config: string | null
}): Promise<any> {
  const cfg = job.config ? safeParseJSON(job.config) : {}
  switch (job.jobType) {
    case "daily_recommendation":
      return runDailyRecommendation(job.tenantId, cfg)
    case "broadcast_send":
      return runBroadcastSend(job.tenantId, cfg)
    case "reminder_dispatch":
      return runReminderDispatch(job.tenantId)
    case "report_generate":
      return runReportGenerate(job.tenantId, cfg)
    case "auto_execute_tier0":
      return autoExecuteTier0(job.tenantId)
    case "daily_checklist":
      return runDailyChecklist(job.tenantId)
    case "customer_recompute":
      return runCustomerRecompute(job.tenantId, cfg)
    case "campaign_step_processor":
      return runCampaignStepProcessor()
    // ─── Wave 1 (REST-GAP-W1) — Restaurant ERP scheduler dispatch ──────────
    // These jobTypes were created by reservation-service.confirmReservation +
    // compliance-service.scheduleLicenseReminders + table-service +
    // reservation-service since Phase 2/4, but the scheduler had no case for
    // them — they sat in the ScheduledJob table as dead-letter rows. Wave 1
    // wires them up so the 2h + 30min reservation reminders, FSSAI license
    // reminders, expired table-hold release, and no-show sweep actually fire.
    case "reservation_reminder": {
      const reservationId = cfg?.reservationId
      const reminderType = cfg?.reminderType
      if (!reservationId) {
        return { skipped: true, reason: "Missing reservationId in config" }
      }
      return runReservationReminder(job.tenantId, String(reservationId), String(reminderType || "2h"))
    }
    case "restaurant_license_reminder": {
      const licenseId = cfg?.licenseId
      if (!licenseId) {
        return { skipped: true, reason: "Missing licenseId in config" }
      }
      return runRestaurantLicenseReminder(job.tenantId, String(licenseId))
    }
    case "release_expired_table_holds":
      return runReleaseExpiredTableHolds(job.tenantId)
    case "restaurant_no_show_sweep":
      return runRestaurantNoShowSweep(job.tenantId)
    // ─── Phase 1 (channel connection layer) — channel sync tick ──────────
    // Each call walks syncProgress forward by `step` (default 1) until it
    // reaches syncTotal, then marks the channel syncStatus="completed" +
    // deactivates this job. Used by channel-service.startSync to simulate the
    // "syncing — X of Y conversations" progress indicator.
    case "channel_sync": {
      const { tickChannelSync } = await import("./channel-service")
      return tickChannelSync(job)
    }
    // ─── Phase 3 (automation rules engine) — automation evaluator ────────
    // Runs every 1 minute (per the seed job's cronPattern "*/1 * * * *").
    // Sweeps every tenant with enabled automation rules:
    //   - no_reply_within rules: conversations where the last message was
    //     from a customer AND no reply was sent within the configured
    //     duration. Fires the rule's actions (e.g. escalate).
    //   - business_hours rules: when the tenant transitions from inside to
    //     outside business hours (or vice versa), fire the rule's actions on
    //     recent inbound conversations that need an auto-reply.
    case "automation_evaluator": {
      return runAutomationEvaluator(job.tenantId)
    }
    // ─── Phase 4 (KB self-learning) — weekly self-learning pass ───────────
    // Runs every Monday at 2 AM (seeded in seed-scheduled-jobs.ts as
    // "0 2 * * 1"). Sweeps resolved conversations from the last 7 days with
    // ≥ 4 messages, sends each to the Z.AI LLM to extract Q&A pairs, and
    // creates pending SelfLearningProposal rows. Idempotent — skips
    // conversations that already have proposals. The owner reviews the
    // proposals via /api/v1/kb/self-learning/proposals and approves/rejects
    // them.
    case "self_learning_pass": {
      return runSelfLearningPassJob(job.tenantId)
    }
    // ─── Phase E7 gap-fix #11 — Copilot self-learning pass ──────────────────
    // Daily sweep of thumbs-down Copilot messages. Extracts learning pairs
    // + updates per-tenant TenantToolOverride.customExamples.
    case "copilot_self_learning_pass": {
      return runCopilotSelfLearningPassJob(job.tenantId)
    }
    // ─── Phase 7 — Daily counter reset for safe-send layer ──────────────────
    // Runs at midnight IST. Resets sendsToday + newContactsToday to 0 for
    // every connected channel. Also clears isNewNumber for channels whose
    // connectedSince is older than the configured threshold.
    case "daily_counter_reset": {
      const { resetDailyCounters } = await import("./safe-send-service")
      return resetDailyCounters(job.tenantId)
    }
    // ─── Phase 8 — Webhook retry sweep ───────────────────────────────────────
    // Runs every 30 seconds. Picks up every WebhookDelivery row whose
    // status="retrying" AND nextRetryAt <= now, attempts delivery again.
    // Rows that succeed move to "delivered"; rows that hit maxAttempts move
    // to "failed"; rows that still need more retries stay "retrying" with the
    // next backoff slot. Idempotent — a sweep with no due rows is a no-op.
    case "webhook_retry": {
      const { sweepDueRetries } = await import("./event-emitter")
      return sweepDueRetries({ tenantId: job.tenantId })
    }
    case "retention_sweep": {
      const { runRetentionSweep } = await import("./retention-service")
      const maxAgeDays = (job.config as any)?.maxAgeDays ?? 730
      return runRetentionSweep(job.tenantId, maxAgeDays)
    }
    case "integration_sync": {
      const { sweepDueSyncJobs } = await import("./integrations/sync-engine")
      return sweepDueSyncJobs(10)
    }
    // ─── Phase 4: ASSET promotion recurrence ──────────────────────────────
    // Picks up due recurring promotions, creates child promotions, + sends them.
    // Not tenant-scoped — runs globally (all tenants with due recurring promos).
    case "asset_promotion_recurrence": {
      const { processRecurringPromotions } = await import("./asset-promotion-service")
      return processRecurringPromotions()
    }
    default:
      return { skipped: true, reason: `Unknown jobType "${job.jobType}"` }
  }
}

// ─── Concrete job runners ───────────────────────────────────────────────────

// Generate AI recommendations for the top-N customers by LTV. Default N=10
// to keep the LLM calls bounded per cron tick.
//
// P06: After generating per-customer recommendations, also runs the
// industry-specific daily actions (e.g. restaurant: generate today's special
// broadcast; medical: check refills due; electronics: check warranty expiring;
// salon: send appointment reminders; etc.). The industry actions are
// idempotent within 24h so it's safe for the scheduler to call repeatedly.
async function runDailyRecommendation(tenantId: string, cfg: any): Promise<any> {
  const limit = Math.max(1, Math.min(Number(cfg.limit || 10), 50))
  const topCustomers = await db.customer.findMany({
    where: { tenantId },
    orderBy: { lifetimeValue: "desc" },
    take: limit,
    select: { id: true, name: true, lifetimeValue: true },
  })
  let generated = 0
  let failed = 0
  const details: any[] = []
  for (const c of topCustomers) {
    try {
      const result = await generateRecommendations(tenantId, c.id)
      generated += result.recommendations.length
      details.push({ customerId: c.id, name: c.name, recs: result.recommendations.length })
    } catch {
      failed++
    }
  }

  // ─── P06: Industry-specific proactive actions ────────────────────────────
  // Run after the generic recommendations so industry broadcasts/dispatches are
  // created in the same cron tick. Industry actions are idempotent within 24h.
  let industryResult: { ok: number; skipped: number; failed: number; actions: any[] } | null = null
  try {
    const results = await runIndustryDailyActions(tenantId)
    industryResult = {
      ok: results.filter((r) => r.status === "ok").length,
      skipped: results.filter((r) => r.status === "skipped").length,
      failed: results.filter((r) => r.status === "failed").length,
      actions: results,
    }
  } catch (e: any) {
    industryResult = {
      ok: 0,
      skipped: 0,
      failed: 1,
      actions: [{ actionId: "industry_daily", status: "failed", reason: e?.message || String(e) }],
    }
  }

  return {
    topCustomers: topCustomers.length,
    recommendationsGenerated: generated,
    failed,
    customers: details,
    industryActions: industryResult,
  }
}

// Execute any approved broadcasts whose scheduledAt has passed. Useful for
// the "scheduled broadcast" path — owner schedules a 9 AM broadcast, the
// scheduler picks it up at 9 AM and executes.
async function runBroadcastSend(tenantId: string, _cfg: any): Promise<any> {
  const now = new Date()
  const due = await db.broadcast.findMany({
    where: {
      tenantId,
      status: "approved",
      scheduledAt: { lte: now },
    },
    select: { id: true, name: true },
    take: 20,
  })
  let sent = 0
  let failed = 0
  for (const b of due) {
    try {
      const result = await executeBroadcast(b.id)
      sent += result.sent
      failed += result.failed
    } catch (e) {
      console.error("[scheduler] broadcast_send failed:", b.id, e)
    }
  }
  return { broadcasts: due.length, sent, failed }
}

// Run the reminder engine end-to-end: check + dispatch + send.
async function runReminderDispatch(tenantId: string): Promise<any> {
  const checked = await checkAndDispatchReminders(tenantId)
  const sent = await executeReminderDispatches(tenantId)
  return { checked: checked.checked, created: checked.created, sent: sent.sent, failed: sent.failed, skipped: sent.skipped }
}

// Generate a daily insight report.
//
// P06: On Mondays, also runs the industry-specific weekly actions (e.g.
// restaurant: weekly summary; agency: client health report). The weekly
// actions are idempotent within an ISO week so it's safe to call repeatedly.
//
// P07: Always runs recomputeSegments + triggerSegmentActions after the
// insight report. recomputeSegments reconciles SegmentMembership rows for
// the 7 auto-segments (catches drift from manual customer segment overrides
// and from time-based rules like daysSinceVisit > 45). triggerSegmentActions
// is a safety-net that creates AiActionProposals for at-risk/churned/newly-VIP
// customers who haven't received one in the last 7 days. Both are idempotent.
async function runReportGenerate(tenantId: string, _cfg: any): Promise<any> {
  const result = await generateDailyInsight(tenantId)

  // ─── P06: Industry-specific weekly actions (Mondays only) ──────────────
  // We use the JavaScript getDay() so 1 = Monday. Run on Monday in the
  // tenant's local timezone (the scheduler runs in IST in production).
  let industryWeeklyResult: { ok: number; skipped: number; failed: number; actions: any[] } | null = null
  const today = new Date().getDay()
  if (today === 1) {
    try {
      const results = await runIndustryWeeklyActions(tenantId)
      industryWeeklyResult = {
        ok: results.filter((r) => r.status === "ok").length,
        skipped: results.filter((r) => r.status === "skipped").length,
        failed: results.filter((r) => r.status === "failed").length,
        actions: results,
      }
    } catch (e: any) {
      industryWeeklyResult = {
        ok: 0,
        skipped: 0,
        failed: 1,
        actions: [{ actionId: "industry_weekly", status: "failed", reason: e?.message || String(e) }],
      }
    }
  }

  // ─── P07: Segmentation engine sweep ─────────────────────────────────
  // recomputeSegments syncs SegmentMembership rows with each customer's
  // current Customer.segment (and the LTV-based high_value segment).
  // triggerSegmentActions creates win-back / churn-follow-up / VIP-upgrade
  // AiActionProposals for customers who haven't received one in 7d.
  let segmentResult: { recompute: any; triggerActions: any } | null = null
  try {
    const recompute = await recomputeSegments(tenantId)
    const triggerActions = await triggerSegmentActions(tenantId)
    segmentResult = { recompute, triggerActions }
  } catch (e: any) {
    segmentResult = {
      recompute: { error: e?.message || String(e) },
      triggerActions: { error: e?.message || String(e) },
    }
  }

  return {
    reportId: result.reportId,
    period: result.period,
    industryWeekly: industryWeeklyResult,
    segments: segmentResult,
  }
}

// Bootstrap today's daily checklist for the tenant by re-seeding the recurring
// items for today. Mirrors the GET /api/v1/ops/checklist auto-seed path, but
// here we run it ahead-of-time so the owner sees a populated list at 7 AM.
async function runDailyChecklist(tenantId: string): Promise<any> {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  const existing = await db.dailyChecklistItem.findMany({
    where: { tenantId, date: { gte: startOfDay, lt: endOfDay } },
    select: { id: true },
    take: 1,
  })
  if (existing.length > 0) {
    return { seeded: false, reason: "already_seeded" }
  }

  const recurring = await db.dailyChecklistItem.findMany({
    where: { tenantId, isRecurring: true },
    distinct: ["task"],
    orderBy: { createdAt: "asc" },
    take: 20,
  })
  if (recurring.length === 0) {
    return { seeded: false, reason: "no_recurring_templates" }
  }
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

// ─── P07: Customer recompute job ────────────────────────────────────────────
// Weekly batch recompute of every customer's LTV, churn risk, next-purchase,
// segment, and health score. Catches drift caused by time-based rules
// (daysSinceVisit > 45 → at_risk) that fire without a new orderEvent to
// trigger autoSegmentCustomer.
//
// Processes in batches of 50 with no limit by default. A single tenant with
// thousands of customers may take a few minutes — that's fine for a weekly
// background job. Failures are per-customer (one bad row doesn't abort the
// batch) and surfaced in the result for log inspection.
async function runCustomerRecompute(tenantId: string, cfg: any): Promise<any> {
  const limit = typeof cfg.limit === "number" ? Math.max(1, Math.min(cfg.limit, 5000)) : undefined
  const result = await recalculateAllCustomers(tenantId, { limit })
  return {
    total: result.total,
    processed: result.processed,
    failed: result.failed,
    bySegment: result.bySegment,
    durationMs: result.durationMs,
  }
}

// ─── P09: Campaign step processor ────────────────────────────────────────────
// Hourly sweep of all active tenants. For each tenant, walks every active
// campaign enrollment, sends the WhatsApp step that is due, advances the
// enrollment's currentStep, and marks enrollment as completed when the last
// step fires. Condition-guarded steps (previous_read / previous_replied) are
// re-checked on every tick until the condition is met.
//
// The job is seeded per-tenant (one row per tenant in ScheduledJob) but the
// actual work iterates ALL tenants — so we run it from whichever tenant's
// ScheduledJob row fires first and the others' identical rows become no-ops
// for that hour (they'll pick up on the next hour when the first one is no
// longer due). This is acceptable for v1 — the engine is idempotent so a
// double-run only causes a tiny redundant query.
async function runCampaignStepProcessor(): Promise<any> {
  const result = await processCampaignStepsForAllTenants()
  return {
    tenantsProcessed: result.tenantsProcessed,
    totalSent: result.totalSent,
    totalCompleted: result.totalCompleted,
    totalFailed: result.totalFailed,
  }
}

// ─── Wave 1 (REST-GAP-W1) — Restaurant ERP job runners ───────────────────────
// These runners wire the four new jobTypes (reservation_reminder,
// restaurant_license_reminder, release_expired_table_holds,
// restaurant_no_show_sweep) created by Phase 2/4 services into the scheduler
// dispatch. Each runner delegates to the corresponding restaurant-erp service
// function and returns a summary string for the ScheduledJob's lastRunResult.
// Errors are caught + logged so one bad job doesn't crash the scheduler.

/** reservation_reminder — sends a WhatsApp reminder at 2h or 30min before
 *  scheduledAt. Created by reservation-service.confirmReservation. */
async function runReservationReminder(
  tenantId: string,
  reservationId: string,
  reminderType: string,
): Promise<any> {
  try {
    const { sendReservationReminder } = await import("./restaurant-erp/reservation-service")
    const result = await sendReservationReminder(tenantId, reservationId, reminderType)
    return {
      reservationId,
      reminderType,
      sent: result.success ? result.data.sent : false,
      reason: result.success ? result.data.reason : result.error,
    }
  } catch (e: any) {
    console.error("[scheduler] reservation_reminder failed:", reservationId, e)
    return { reservationId, reminderType, error: e?.message || String(e) }
  }
}

/** restaurant_license_reminder — sends a WhatsApp reminder about an expiring
 *  FSSAI/license. Created by compliance-service.scheduleLicenseReminders. */
async function runRestaurantLicenseReminder(
  tenantId: string,
  licenseId: string,
): Promise<any> {
  try {
    const { sendLicenseReminder } = await import("./restaurant-erp/compliance-service")
    const result = await sendLicenseReminder(tenantId, licenseId)
    return {
      licenseId,
      sent: result.success ? result.data.sent : false,
      reason: result.success ? result.data.reason : result.error,
    }
  } catch (e: any) {
    console.error("[scheduler] restaurant_license_reminder failed:", licenseId, e)
    return { licenseId, error: e?.message || String(e) }
  }
}

/** release_expired_table_holds — bulk-release tables whose heldUntil has
 *  passed. Calls table-service.releaseExpiredLocks. */
async function runReleaseExpiredTableHolds(tenantId: string): Promise<any> {
  try {
    const { releaseExpiredLocks } = await import("./restaurant-erp/table-service")
    const result = await releaseExpiredLocks(tenantId)
    return {
      released: result.released.length,
      releasedTableIds: result.released,
    }
  } catch (e: any) {
    console.error("[scheduler] release_expired_table_holds failed:", tenantId, e)
    return { error: e?.message || String(e) }
  }
}

/** restaurant_no_show_sweep — finds confirmed reservations whose
 *  scheduledAt + 30 min has passed and marks them as no-show. Releases the
 *  linked table + flags the guest for winback. */
async function runRestaurantNoShowSweep(tenantId: string): Promise<any> {
  try {
    const { markNoShowForPastReservations } = await import("./restaurant-erp/reservation-service")
    const result = await markNoShowForPastReservations(tenantId)
    if (!result.success) {
      return { error: result.error }
    }
    return {
      markedNoShow: result.data.markedNoShow,
      reservationIds: result.data.reservationIds,
    }
  } catch (e: any) {
    console.error("[scheduler] restaurant_no_show_sweep failed:", tenantId, e)
    return { error: e?.message || String(e) }
  }
}

// ─── Phase 3 — Automation evaluator ──────────────────────────────────────────
// Runs the two scheduler-driven automation sweeps for a tenant:
//   1. no_reply_within: conversations where the last customer message hasn't
//      been replied to within the rule's configured duration.
//   2. business_hours: when business hours transition, fire outside/inside
//      rules on recent inbound conversations.
//
// The seed job (created by the rule-assistant when a no_reply_within or
// business_hours rule is first created) has cronPattern "*/1 * * * *" so
// this runs every minute. Tests can also call runJob directly with a
// fake automation_evaluator job row to drive the sweeps without waiting.
async function runAutomationEvaluator(tenantId: string): Promise<any> {
  try {
    const { evaluateNoReplyRules, evaluateBusinessHoursRules } = await import("./automation-engine")
    const [noReply, businessHours] = await Promise.all([
      evaluateNoReplyRules(tenantId).catch((e: any) => {
        console.error("[scheduler] automation no_reply sweep failed:", e)
        return { swept: 0, fired: 0, error: e?.message || String(e) }
      }),
      evaluateBusinessHoursRules(tenantId).catch((e: any) => {
        console.error("[scheduler] automation business_hours sweep failed:", e)
        return { fired: 0, error: e?.message || String(e) }
      }),
    ])
    return {
      noReply,
      businessHours,
    }
  } catch (e: any) {
    console.error("[scheduler] automation_evaluator failed:", tenantId, e)
    return { error: e?.message || String(e) }
  }
}

// ─── Phase 4 — KB self-learning pass ─────────────────────────────────────────
// Weekly sweep of resolved conversations (resolved=true in the last 7 days
// with ≥ 4 messages). Sends each to the Z.AI LLM with a strict prompt to
// extract Q&A pairs that would be useful for future customers asking similar
// questions. For each pair with confidence ≥ 0.7 that isn't already in the
// KB (cosine similarity ≥ 0.85), creates a pending SelfLearningProposal row.
// The owner reviews + approves/rejects via /api/v1/kb/self-learning/proposals.
//
// Idempotent: skips conversations that already have proposals. Safe for the
// scheduler to call weekly even if the previous run is still running.
async function runSelfLearningPassJob(tenantId: string): Promise<any> {
  try {
    const { runSelfLearningPass } = await import("./self-learning-service")
    const result = await runSelfLearningPass(tenantId)
    return {
      conversationsProcessed: result.conversationsProcessed,
      conversationsSkipped: result.conversationsSkipped,
      proposalsCreated: result.proposalsCreated,
      proposalsSkipped: result.proposalsSkipped,
      errors: result.errors,
    }
  } catch (e: any) {
    console.error("[scheduler] self_learning_pass failed:", tenantId, e)
    return { error: e?.message || String(e) }
  }
}

// ─── Phase E7 gap-fix #11 — Copilot self-learning pass ─────────────────────
// Daily sweep of thumbs-down Copilot messages. Extracts (preferred, rejected)
// pairs + updates per-tenant TenantToolOverride.customExamples. The frozen
// global prompt is never mutated.
//
// Wired to the daily job schedule alongside the KB self-learning pass.
async function runCopilotSelfLearningPassJob(tenantId: string): Promise<any> {
  try {
    const { runSelfLearningPass } = await import("./copilot/self-learning")
    const result = await runSelfLearningPass(tenantId)
    return {
      extracted: result.extracted,
      applied: result.applied,
      discarded: result.discarded,
      errors: result.errors,
    }
  } catch (e: any) {
    console.error("[scheduler] copilot_self_learning_pass failed:", tenantId, e)
    return { error: e?.message || String(e) }
  }
}

// ─── Cron pattern → next-run date ───────────────────────────────────────────
// Minimal cron parser. Supports the patterns the seed jobs use:
//   "0 9 * * *"     → 9 AM every day
//   "0 */6 * * *"   → every 6 hours
//   "0 0 * * 1"     → every Monday at midnight
//   "0 6 * * 1"     → every Monday at 6 AM (P07 customer_recompute)
// We don't implement the full cron grammar — anything we can't parse falls
// back to a 24h interval (safe default).
function computeNextRun(cronPattern: string, from: Date): Date {
  try {
    const parts = cronPattern.trim().split(/\s+/)
    if (parts.length !== 5) return new Date(from.getTime() + 24 * 60 * 60 * 1000)
    const [minStr, hourStr, domStr, _monthStr, dowStr] = parts
    const next = new Date(from)

    // ─── "0 9 * * *" → today 9 AM (or tomorrow 9 AM if past) ──────────────
    // Skip if hourStr uses the "*/N" syntax (handled by the every-N-hours
    // branch below).
    if (
      minStr !== "*" &&
      hourStr !== "*" &&
      !hourStr.startsWith("*/") &&
      domStr === "*" &&
      dowStr === "*"
    ) {
      const min = parseInt(minStr, 10)
      const hour = parseInt(hourStr, 10)
      next.setHours(hour, min, 0, 0)
      if (next.getTime() <= from.getTime()) {
        next.setDate(next.getDate() + 1)
      }
      return next
    }

    // ─── "0 6 * * 1" → next Monday at HH:MM ──────────────────────────────
    // dowStr is a single digit 0-6 (0=Sunday). Walk forward day-by-day until
    // we land on the right weekday at/after the target time.
    if (
      minStr !== "*" &&
      hourStr !== "*" &&
      domStr === "*" &&
      dowStr !== "*" &&
      !dowStr.startsWith("*/")
    ) {
      const min = parseInt(minStr, 10)
      const hour = parseInt(hourStr, 10)
      const targetDow = parseInt(dowStr, 10)
      if (!isNaN(min) && !isNaN(hour) && !isNaN(targetDow)) {
        next.setHours(hour, min, 0, 0)
        // If the target time today has already passed OR today is not the
        // target weekday, walk forward up to 7 days.
        for (let i = 0; i < 8; i++) {
          if (next.getDay() === targetDow && next.getTime() > from.getTime()) {
            return next
          }
          next.setDate(next.getDate() + 1)
        }
      }
    }

    // ─── "0 */N * * *" → every N hours ───────────────────────────────────
    if (hourStr.startsWith("*/")) {
      const hours = parseInt(hourStr.slice(2), 10)
      if (!isNaN(hours) && hours > 0) {
        return new Date(from.getTime() + hours * 60 * 60 * 1000)
      }
    }

    // ─── "*/N * * * *" → every N minutes ─────────────────────────────────
    if (minStr.startsWith("*/")) {
      const mins = parseInt(minStr.slice(2), 10)
      if (!isNaN(mins) && mins > 0) {
        return new Date(from.getTime() + mins * 60 * 1000)
      }
    }

    // Fallback: 24h interval
    return new Date(from.getTime() + 24 * 60 * 60 * 1000)
  } catch {
    return new Date(from.getTime() + 24 * 60 * 60 * 1000)
  }
}

function safeParseJSON(s: string): any {
  try {
    return JSON.parse(s)
  } catch {
    return {}
  }
}
