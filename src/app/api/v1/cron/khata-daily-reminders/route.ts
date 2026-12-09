import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendKhataPaymentReminders } from "@/lib/kirana/khata-reminder-service"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/cron/khata-daily-reminders?secret=...
// POST /api/v1/cron/khata-daily-reminders?secret=...
//
// Runs daily at 10 AM IST. For each tenant with businessType="retail" +
// khaataEnabled=true, calls sendKhataPaymentReminders which sends 7-day /
// 15-day / 30-day reminders to customers with outstanding khata balances.
//
// Auth: ?secret=KHATA_CRON_SECRET env var. Same as the monthly billing cron.
// ─── Phase 3 gap-fix (M7): the secret is now REQUIRED (returns 401 if the
// env var is missing — prevents public cron triggering in production).
//
// The reminder cadence is based on the KhataBill.sentAt timestamp:
//   - 7+ days after the bill's sentAt → khata_7d (friendly reminder)
//   - 15+ days → khata_15d (urgent reminder)
//   - 30+ days → khata_30d (warning + mentions potential suspension)
//
// Each reminder is sent AT MOST ONCE per bill (idempotency via the
// AiReminderLog). If the tenant has khaataAutoSuspend=true, the 30-day
// reminder also flips the customer's khaataStatus to "suspended".
async function runCron() {
  const tenants = await db.tenant.findMany({
    where: { businessType: "retail", khaataEnabled: true, status: "active" },
    select: { id: true, name: true },
  })

  const tenantResults: any[] = []
  let totals = {
    tenantsProcessed: 0,
    remindersSent: 0,
    remindersSkipped: 0,
    whatsappSent: 0,
    whatsappFailed: 0,
    autoSuspended: 0,
  }

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      const r = await sendKhataPaymentReminders({ tenantId: tenant.id })
      result.remindersSent = r.remindersSent
      result.remindersSkipped = r.remindersSkipped
      result.whatsappSent = r.whatsappSent
      result.whatsappFailed = r.whatsappFailed
      result.autoSuspended = r.autoSuspended
      totals.tenantsProcessed++
      totals.remindersSent += r.remindersSent
      totals.remindersSkipped += r.remindersSkipped
      totals.whatsappSent += r.whatsappSent
      totals.whatsappFailed += r.whatsappFailed
      totals.autoSuspended += r.autoSuspended
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/khata-daily-reminders] tenant ${tenant.id} failed:`, err?.message || err)
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  // ─── Phase 3 gap-fix (M7): require KHATA_CRON_SECRET (no longer optional).
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.KHATA_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "KHATA_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}

export async function POST(req: NextRequest) {
  // ─── Phase 3 gap-fix (M7): same auth as GET.
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.KHATA_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "KHATA_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}
