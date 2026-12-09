import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r6-every-15-min-tick?secret=R6_CRON_SECRET
//
// Runs every 15 minutes from 9 AM to 9 PM IST. For each tenant with
// AiEmployeeRoleConfig { roleId: "R6", isActive: true }:
//   1. Check if current time is between 9 AM and 9 PM IST (skip outside this window)
//   2. Re-register event bus subscriptions (serverless cold-start fix)
//   3. buildR6BackOfficeContext(tenantId)
//   4. detectAllBackOfficeAnomalies(ctx) — 7 detectors, max 5, dedup 24h
//   5. routeAllAnomalies(tenantId, anomalies) — creates R6AnomalyAlert rows + emits events
//   6. Return: { tenantsProcessed, anomaliesDetected, anomaliesRouted }
//
// Phase 3 Do Not #1: Do NOT run anomaly detection outside the 9 AM-9 PM window.
// Phase 3 Do Not #2: Max 5 anomaly alerts per tenant per 15-min run.

async function runCron() {
  // Check if current time is within 9 AM - 9 PM IST
  // IST = UTC + 5:30. We approximate by using local server time — in production
  // this would use a timezone-aware check.
  const now = new Date()
  // Phase 3 P0 fix: proper IST conversion (UTC + 5:30)
  // IST hour = (UTC hour + 5 + floor((UTC minute + 30) / 60)) % 24
  const istHour = (now.getUTCHours() + 5 + Math.floor((now.getUTCMinutes() + 30) / 60)) % 24

  // Skip outside 9 AM - 9 PM IST (per PRD §8 + Phase 3 Do Not #1)
  if (istHour < 9 || istHour >= 21) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: `Outside 9 AM - 9 PM IST window (current IST hour: ${istHour})`,
      tenantsProcessed: 0,
      anomaliesDetected: 0,
      anomaliesRouted: 0,
    })
  }

  const tenants = await db.tenant.findMany({
    where: { aiRoleConfigs: { some: { roleId: "R6", isActive: true } }, status: "active" },
    select: { id: true, name: true, businessType: true },
  })

  let totals = {
    tenantsProcessed: 0,
    anomaliesDetected: 0,
    anomaliesRouted: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Re-register event bus subscriptions (serverless cold-start fix)
      try {
        const { initializeR6EventSubscriptions } = await import("@/lib/r6-backoffice/event-subscriptions")
        initializeR6EventSubscriptions()
      } catch {}
      try {
        const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
        initializeCrossRoleSubscriptions()
      } catch {}

      // 2. Build context
      const { buildR6BackOfficeContext } = await import("@/lib/r6-backoffice/context-builder")
      const ctx = await buildR6BackOfficeContext(tenant.id)

      // 3. Detect anomalies (7 detectors, max 5, dedup 24h)
      const { detectAllBackOfficeAnomalies } = await import("@/lib/r6-backoffice/anomaly-detector")
      const anomalies = await detectAllBackOfficeAnomalies(ctx)
      result.anomaliesDetected = anomalies.length
      totals.anomaliesDetected += anomalies.length

      // 4. Route anomalies (creates R6AnomalyAlert rows + emits events)
      if (anomalies.length > 0) {
        const { routeAllAnomalies } = await import("@/lib/r6-backoffice/orchestrator")
        const routeResult = await routeAllAnomalies(tenant.id, anomalies)
        result.anomaliesRouted = routeResult.routed
        result.anomaliesFailed = routeResult.failed
        totals.anomaliesRouted += routeResult.routed
      }

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r6-every-15-min-tick] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R6_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: "R6_CRON_SECRET env var not set" }, { status: 401 })
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}

export async function POST(req: NextRequest) {
  return GET(req)
}
