import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { sendMonthlyKhataBills } from "@/lib/kirana/khata-billing-service"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/cron/khata-monthly-billing?secret=...
// POST /api/v1/cron/khata-monthly-billing?secret=...
//
// Runs on the 1st of every month at 9 AM IST. For each tenant with
// businessType="retail" + khaataEnabled=true, calls sendMonthlyKhataBills
// which generates KhataBill rows for every customer with khaataBalance > 0
// + sends the WhatsApp bill with a UPI payment link.
//
// Auth: ?secret=KHATA_CRON_SECRET env var. If KHATA_CRON_SECRET is not set,
// runs without auth (with a warning log) — useful for local development.
//
// The endpoint accepts both GET (for simple cron services that ping a URL)
// and POST (for cron services that send a body). Both behave identically.
//
// Idempotency: sendMonthlyKhataBills checks if a KhataBill already exists
// for the (tenantId, customerId, billingPeriod) before creating a new one.
// So re-running this endpoint on the same day is safe — already-sent bills
// are skipped (counted in `billsSkipped`).
async function runCron(billingPeriod?: string) {
  // ─── Phase 3 gap-fix (M7): require KHATA_CRON_SECRET ───────────────────────
  // The cron endpoints are public callable if KHATA_CRON_SECRET is not set.
  // In production, anyone can trigger the cron (spamming customers with
  // duplicate bills). We now require the secret: if it's missing from the
  // env, we return 401 (the cron won't run). This forces the operator to
  // set the secret in production. (In dev, the operator can set the env
  // var to any value + pass it as ?secret=.)
  const expected = process.env.KHATA_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "KHATA_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
      { status: 401 },
    )
  }

  // Get all retail tenants with khata enabled.
  const tenants = await db.tenant.findMany({
    where: { businessType: "retail", khaataEnabled: true, status: "active" },
    select: { id: true, name: true },
  })

  const tenantResults: any[] = []
  let totals = {
    tenantsProcessed: 0,
    billsGenerated: 0,
    billsSkipped: 0,
    whatsappSent: 0,
    whatsappFailed: 0,
  }

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      const r = await sendMonthlyKhataBills({
        tenantId: tenant.id,
        billingPeriod, // undefined → defaults to previous month
      })
      result.billsGenerated = r.billsGenerated
      result.billsSkipped = r.billsSkipped
      result.whatsappSent = r.whatsappSent
      result.whatsappFailed = r.whatsappFailed
      totals.tenantsProcessed++
      totals.billsGenerated += r.billsGenerated
      totals.billsSkipped += r.billsSkipped
      totals.whatsappSent += r.whatsappSent
      totals.whatsappFailed += r.whatsappFailed
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/khata-monthly-billing] tenant ${tenant.id} failed:`, err?.message || err)
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  // ─── Phase 3 gap-fix (M7): the runCron helper now requires KHATA_CRON_SECRET
  // to be set in the env (returns 401 if missing). We still check the ?secret=
  // query param against the env var here so the request is rejected before
  // runCron is even called (saves a DB query on unauthorized requests).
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
  const billingPeriod = req.nextUrl.searchParams.get("billingPeriod") || undefined
  return runCron(billingPeriod)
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
  // Optional body: { billingPeriod?: string } — overrides the default
  // "previous month" behavior (useful for backfilling or testing).
  let billingPeriod: string | undefined
  try {
    const body = await req.json()
    billingPeriod = body?.billingPeriod || undefined
  } catch {
    // No body or invalid JSON — use the default (previous month).
  }
  return runCron(billingPeriod)
}
