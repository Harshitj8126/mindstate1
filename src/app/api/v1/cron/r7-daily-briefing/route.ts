import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendDailyBriefing } from "@/lib/r7-assistant/briefing-generator"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/cron/r7-daily-briefing?secret=...
// POST /api/v1/cron/r7-daily-briefing?secret=...
//
// Runs daily at 9 AM IST. For each tenant with
// AiEmployeeRoleConfig { roleId: "R7", isActive: true }, generates +
// sends the daily briefing via WhatsApp to Tenant.ownerPhone.
//
// Auth: ?secret=R7_CRON_SECRET env var (required — return 401 if missing).
// Idempotency: checks Tenant.r7LastBriefingAt — skips if sent within
// the last 12 hours (prevents duplicate briefings if the cron runs twice).

async function runCron() {
  const expected = process.env.R7_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R7_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
      { status: 401 },
    )
  }

  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R7", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true, r7LastBriefingAt: true },
  })

  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000)
  const results: any[] = []
  let totals = {
    tenantsProcessed: 0,
    briefingsSent: 0,
    briefingsSkipped: 0,
    errors: 0,
  }

  // Closed-loop fix: re-register the cross-role + R5 event subscriptions on
  // EVERY cron invocation. The event bus is an in-process EventEmitter —
  // subscriptions are lost on serverless cold-starts. The daily briefing cron
  // is the main entry point for R7 to consume `review.draft_ready` events
  // from R5 (which convert to pending_in_briefing AiActionLog rows that the
  // briefing generator reads). Without this registration, on a cold-start
  // the R5 proposals' review.draft_ready events would be lost.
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

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // Idempotency check: skip if sent within 12 hours
      if (tenant.r7LastBriefingAt && tenant.r7LastBriefingAt > twelveHoursAgo) {
        result.skipped = true
        result.reason = "Briefing sent within last 12 hours"
        totals.briefingsSkipped++
        results.push(result)
        continue
      }

      // ─── Phase 5 deep validation: seed compliance items (idempotent) ────
      try {
        const { seedComplianceItems } = await import("@/lib/r7-assistant/compliance-tracker")
        await seedComplianceItems(tenant.id)
      } catch {}

      // ─── Phase 5 deep validation: compute owner preferences ─────────────
      try {
        const { computeOwnerPreferences } = await import("@/lib/r7-assistant/learning-service")
        await computeOwnerPreferences(tenant.id)
      } catch {}

      // ─── Phase 6 deep validation: check owner engagement ─────────────
      try {
        const { checkOwnerEngagement, sendCheckInMessage } = await import("@/lib/r7-assistant/edge-cases")
        const engagement = await checkOwnerEngagement(tenant.id)
        if (engagement.shouldSendCheckIn) {
          // Owner hasn't engaged in 7 days — send the check-in message instead
          await sendCheckInMessage(tenant.id)
          result.checkInSent = true
          result.skipped = true
          result.reason = "Sent engagement check-in (7 days of no reply)"
          totals.briefingsSkipped++
          results.push(result)
          continue
        }
        if (engagement.shouldReduceFrequency) {
          // 3 days of no reply — reduce to weekly (skip daily briefing)
          // Only send on Mondays
          const today = new Date().getDay()
          if (today !== 1) {
            result.skipped = true
            result.reason = "Reduced to weekly (3 days of no reply)"
            totals.briefingsSkipped++
            results.push(result)
            continue
          }
        }
      } catch {}

      const { sent, briefingText } = await sendDailyBriefing(tenant.id)
      result.sent = sent
      result.briefingLength = briefingText.length
      totals.tenantsProcessed++
      if (sent) {
        totals.briefingsSent++
      } else {
        totals.errors++
        // ─── Phase 6 edge case 9: no WhatsApp → send push notification ──
        try {
          const { sendPushNotificationIfNoWhatsApp } = await import("@/lib/r7-assistant/edge-cases")
          await sendPushNotificationIfNoWhatsApp(tenant.id, briefingText)
        } catch {}
      }
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r7-daily-briefing] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    results.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults: results })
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
  return runCron()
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
  return runCron()
}
