import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { scanCompetitorPrices } from "@/lib/r7-assistant/competitor-monitor"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/cron/r7-competitor-scan?secret=...
// POST /api/v1/cron/r7-competitor-scan?secret=...
//
// Runs weekly (e.g. every Monday at 8 AM IST, before the daily briefing at 9 AM).
// For each tenant with AiEmployeeRoleConfig { roleId: "R7", isActive: true }:
//   1. Call scanCompetitorPrices(tenantId).
//   2. The scan function sends alerts to the owner if prices are >10% off.
//   3. Return: { tenantsProcessed, productsChecked, alertsSent, errors }.
//
// Auth: ?secret=R7_CRON_SECRET env var (required — 401 if missing or wrong).
// Phase 5 Do Not #4: "Do NOT share competitor price data with the competitor.
// The competitor price data is for the owner's eyes only. R7 does NOT send
// competitor prices to customers or staff."

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R7", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true },
  })

  let totals = {
    tenantsProcessed: 0,
    productsChecked: 0,
    alertsSent: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      const scan = await scanCompetitorPrices(tenant.id)
      result.productsChecked = scan.productsChecked
      result.alertsSent = scan.alerts.length
      result.errors = scan.errors
      totals.tenantsProcessed++
      totals.productsChecked += scan.productsChecked
      totals.alertsSent += scan.alerts.length
      totals.errors += scan.errors.length
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r7-competitor-scan] tenant ${tenant.id} failed:`, err?.message || err)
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
