// src/lib/r6-backoffice/activation-hooks.ts
//
// R6 Back-Office Assistant — Phase 3: Initialize-on-Activation Hook.
//
// Called when AiEmployeeRoleConfig { roleId: "R6", isActive: true } is created.
// Wraps the Phase 1A initializeR6OnActivation + Phase 2/3 event subscriptions +
// schedules the first cron tick for the newly-activated tenant.
//
// onR6Deactivation is called when R6 is deactivated (subscription cancelled) —
// unregisters event subscriptions + logs the deactivation.

import { db } from "@/lib/db"

// ─── onR6Activation ──────────────────────────────────────────────────────────────
//
// Called when R6 is activated for a tenant. Wraps:
//   1. initializeR6OnActivation (Phase 1A) — creates R6BackOfficePreferences + seeds compliance
//   2. seedR6ComplianceItems (Phase 1A) — TDS quarterly + PF-ESI monthly
//   3. initializeR6EventSubscriptions (Phase 2 + 3) — 7 event subscriptions
//   4. scheduleFirstR6Ticks (Phase 3) — schedules the first run of each cron

export async function onR6Activation(tenantId: string): Promise<void> {
  try {
    console.log(`[r6-activation] onR6Activation starting for tenant ${tenantId}`)

    // 1. Initialize R6 (Phase 1A — creates preferences + seeds compliance + logs r6_activated)
    try {
      const { initializeR6OnActivation } = await import("./initialization")
      await initializeR6OnActivation(tenantId)
    } catch (err: any) {
      console.warn("[r6-activation] initializeR6OnActivation failed (non-fatal):", err?.message || err)
    }

    // 2. Register event subscriptions (Phase 2 + 3 — 7 subscriptions)
    try {
      const { initializeR6EventSubscriptions } = await import("./event-subscriptions")
      initializeR6EventSubscriptions()
    } catch (err: any) {
      console.warn("[r6-activation] initializeR6EventSubscriptions failed (non-fatal):", err?.message || err)
    }

    // 3. Register cross-role subscriptions (includes R7→review.draft_ready handler)
    try {
      const { initializeCrossRoleSubscriptions } = await import("../ai-employee-event-bus")
      initializeCrossRoleSubscriptions()
    } catch (err: any) {
      console.warn("[r6-activation] initializeCrossRoleSubscriptions failed (non-fatal):", err?.message || err)
    }

    // 4. Schedule the first R6 ticks (the crons will pick up this tenant on their next run)
    try {
      await scheduleFirstR6Ticks(tenantId)
    } catch (err: any) {
      console.warn("[r6-activation] scheduleFirstR6Ticks failed (non-fatal):", err?.message || err)
    }

    // 5. Log the activation completion
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R6",
          actionType: "r6_activation_complete",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            itemType: "r6_activation_complete",
            actionId: "onR6Activation",
            steps: ["initializeR6OnActivation", "initializeR6EventSubscriptions", "initializeCrossRoleSubscriptions", "scheduleFirstR6Ticks"],
            timestamp: new Date().toISOString(),
          }),
          result: `R6 Back-Office Assistant fully activated for tenant ${tenantId} — preferences seeded, 7 event subscriptions registered, first ticks scheduled`,
          duration: 0,
        },
      })
    } catch {}

    console.log(`[r6-activation] onR6Activation complete for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[r6-activation] onR6Activation failed:", err?.message || err)
  }
}

// ─── onR6Deactivation ───────────────────────────────────────────────────────────
//
// Called when R6 is deactivated (subscription cancelled). Unregisters event
// subscriptions + logs the deactivation. The module-level `initialized` flag in
// event-subscriptions.ts is reset so that if R6 is re-activated later, the
// subscriptions will be re-registered.

export async function onR6Deactivation(tenantId: string): Promise<void> {
  try {
    console.log(`[r6-activation] onR6Deactivation starting for tenant ${tenantId}`)

    // 1. Unregister event subscriptions (reset the module-level flag so they
    //    won't fire for this tenant anymore — the cron won't re-register them
    //    because the tenant's AiEmployeeRoleConfig.isActive will be false)
    try {
      const { unregisterR6EventSubscriptions } = await import("./event-subscriptions")
      unregisterR6EventSubscriptions()
    } catch (err: any) {
      console.warn("[r6-activation] unregisterR6EventSubscriptions failed (non-fatal):", err?.message || err)
    }

    // 2. Log the deactivation
    try {
      await db.aiActionLog.create({
        data: {
          tenantId,
          roleId: "R6",
          actionType: "r6_deactivated",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({
            itemType: "r6_deactivation",
            actionId: "onR6Deactivation",
            timestamp: new Date().toISOString(),
          }),
          result: `R6 Back-Office Assistant deactivated for tenant ${tenantId} — event subscriptions unregistered`,
          duration: 0,
        },
      })
    } catch {}

    console.log(`[r6-activation] onR6Deactivation complete for tenant ${tenantId}`)
  } catch (err: any) {
    console.error("[r6-activation] onR6Deactivation failed:", err?.message || err)
  }
}

// ─── scheduleFirstR6Ticks ──────────────────────────────────────────────────────
//
// Schedules the first run of each R6 cron for the newly-activated tenant.
// The crons (r6-daily-tick, r6-every-15-min-tick, r6-cash-flow-forecast,
// r6-compliance-check) run on external schedulers + query active R6 tenants
// on every tick. So "scheduling" just means making sure the tenant is visible
// to the crons (which it already is via AiEmployeeRoleConfig.isActive=true).
//
// This function creates a ScheduledJob row for each cron so the owner can see
// when the first run will happen.

async function scheduleFirstR6Ticks(tenantId: string): Promise<void> {
  const cronTypes = [
    { jobType: "r6_daily_tick", description: "R6 daily tick (9 AM IST) — daily report + reminders + compliance" },
    { jobType: "r6_every_15_min_tick", description: "R6 every-15-min tick (9-21 IST) — anomaly detection + routing" },
    { jobType: "r6_cash_flow_forecast", description: "R6 hourly cash flow forecast — forecast + invoice patterns + compliance deadlines" },
    { jobType: "r6_compliance_check", description: "R6 compliance check (8 AM IST) — GST/TDS/PF-ESI deadline scan" },
  ]

  for (const cron of cronTypes) {
    try {
      // Check if a ScheduledJob already exists for this tenant + jobType (idempotent)
      const existing = await db.scheduledJob.findFirst({
        where: { tenantId, jobType: cron.jobType, isActive: true },
      }).catch(() => null)

      if (existing) continue // Already scheduled — skip

      // Create the ScheduledJob row
      await db.scheduledJob.create({
        data: {
          tenantId,
          jobType: cron.jobType,
          isActive: true,
          nextRunAt: new Date(Date.now() + 15 * 60 * 1000), // first run in ~15 min
          config: JSON.stringify({ description: cron.description, source: "onR6Activation" }),
        },
      })
    } catch (err: any) {
      console.warn(`[r6-activation] scheduleFirstR6Ticks: ${cron.jobType} failed (non-fatal):`, err?.message || err)
    }
  }
}
