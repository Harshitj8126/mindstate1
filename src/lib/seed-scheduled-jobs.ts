// Seeds default ScheduledJob rows for a new tenant.
// Called on signup so the AI Employee starts working immediately.

import { db } from "./db"

const DEFAULT_JOBS = [
  { jobType: "daily_recommendation", cronPattern: "0 10 * * *", config: '{}' },
  { jobType: "broadcast_send", cronPattern: "*/10 * * * *", config: '{}' },
  { jobType: "reminder_dispatch", cronPattern: "0 9 * * *", config: '{}' },
  { jobType: "report_generate", cronPattern: "0 20 * * *", config: '{}' },
  { jobType: "auto_execute_tier0", cronPattern: "*/30 * * * *", config: '{}' },
  { jobType: "daily_checklist", cronPattern: "0 8 * * *", config: '{}' },
  // P07: weekly customer recompute (Monday 6 AM). Recomputes every customer's
  // LTV, churn risk, next-purchase, segment, and health score. Catches drift
  // caused by time-based rules (daysSinceVisit > 45 → at_risk) without a new
  // orderEvent to trigger autoSegmentCustomer.
  { jobType: "customer_recompute", cronPattern: "0 6 * * 1", config: '{}' },
  // P09: hourly campaign step processor. Walks every active enrollment across
  // every tenant, sends the WhatsApp step that is due, advances currentStep.
  // Seeded per-tenant but the runner iterates all tenants (idempotent).
  { jobType: "campaign_step_processor", cronPattern: "0 * * * *", config: '{}' },
  // Phase 3: automation evaluator. Runs every 1 minute to sweep
  // no_reply_within + business_hours rules. Idempotent — only fires on
  // conversations matching the trigger criteria.
  { jobType: "automation_evaluator", cronPattern: "*/1 * * * *", config: '{}' },
  // Phase 4: KB self-learning pass. Runs every Monday at 2 AM. Sweeps
  // resolved conversations from the last 7 days with ≥ 4 messages, sends
  // each to the LLM to extract Q&A pairs, creates pending proposals for
  // the owner to review. Idempotent — skips conversations that already
  // have proposals. The owner approves/rejects via the KB UI; proposals
  // are NEVER added silently to the KB (requirement 4).
  { jobType: "self_learning_pass", cronPattern: "0 2 * * 1", config: '{}' },
  // Phase 7: daily counter reset for the safe-send layer. Runs at midnight
  // IST (the cron literal "0 0 * * *" maps to 00:00 local server time).
  // Resets sendsToday + newContactsToday to 0 for every connected channel
  // and clears isNewNumber for channels older than the configured threshold
  // (default 30 days). Without this, daily caps would never reset and a
  // channel would lock up permanently after hitting its first 100 sends.
  { jobType: "daily_counter_reset", cronPattern: "0 0 * * *", config: '{}' },
  // Phase 8: webhook retry sweep. Runs every minute (the cron parser
  // supports 5-field `*/N * * * *` for every N minutes — for a 30s interval
  // in production, deploy a real cron job hitting /api/v1/scheduler at 30s
  // granularity; the runner itself just iterates due rows). Picks up every
  // WebhookDelivery row whose status="retrying" AND nextRetryAt <= now,
  // attempts delivery again with the same HMAC signing. Idempotent.
  { jobType: "webhook_retry", cronPattern: "*/1 * * * *", config: '{}' },
  // P3 Phase 4: ASSET promotion recurrence sweep. Runs hourly to pick up
  // due recurring promotions, create child promotions, + send them.
  // The runner (processRecurringPromotions) iterates ALL tenants with
  // due recurring promos — not tenant-scoped.
  { jobType: "asset_promotion_recurrence", cronPattern: "0 * * * *", config: '{}' },
]

export async function seedScheduledJobs(tenantId: string) {
  const existing = await db.scheduledJob.count({ where: { tenantId } })
  if (existing > 0) {
    // Backfill any newly-added default jobs that this tenant is missing.
    // (Old tenants created before P09 won't have the campaign_step_processor
    // job — this loop adds it without touching existing rows.)
    const existingTypes = await db.scheduledJob.findMany({
      where: { tenantId },
      select: { jobType: true },
      distinct: ["jobType"],
    })
    const existingSet = new Set(existingTypes.map((j) => j.jobType))
    const now = new Date()
    for (const job of DEFAULT_JOBS) {
      if (!existingSet.has(job.jobType)) {
        await db.scheduledJob.create({
          data: {
            tenantId,
            jobType: job.jobType,
            cronPattern: job.cronPattern,
            config: job.config,
            nextRunAt: now,
            isActive: true,
          },
        })
      }
    }
    return // already seeded
  }

  const now = new Date()
  for (const job of DEFAULT_JOBS) {
    await db.scheduledJob.create({
      data: {
        tenantId,
        jobType: job.jobType,
        cronPattern: job.cronPattern,
        config: job.config,
        nextRunAt: now, // run immediately on first cycle
        isActive: true,
      },
    })
  }
}
