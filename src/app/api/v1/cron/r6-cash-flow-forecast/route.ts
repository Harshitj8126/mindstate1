import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r6-cash-flow-forecast?secret=R6_CRON_SECRET
//
// Runs hourly. For each tenant with AiEmployeeRoleConfig
// { roleId: "R6", isActive: true }:
//   1. Re-register event bus subscriptions (serverless cold-start fix)
//   2. getUnifiedCashFlowForecast(tenantId, 30) — publishes cashflow.shortfall_predicted
//      + cashflow.anomaly_detected events internally
//   3. detectInvoiceOverduePattern(tenantId) — publishes invoice.overdue_pattern events
//   4. Check compliance items due in 7 days → publishComplianceDeadlineApproaching
//   5. Update lastCashFlowForecastAt

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: { aiRoleConfigs: { some: { roleId: "R6", isActive: true } }, status: "active" },
    select: { id: true, name: true },
  })

  let totals = {
    tenantsProcessed: 0,
    forecastsGenerated: 0,
    shortfallsDetected: 0,
    anomaliesDetected: 0,
    overduePatternsDetected: 0,
    deadlinesApproaching: 0,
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

      // 2. Run the unified cash flow forecast (publishes shortfall + anomaly events internally)
      const { getUnifiedCashFlowForecast } = await import("@/lib/r6-backoffice/cash-flow-monitor")
      const forecast = await getUnifiedCashFlowForecast(tenant.id, 30)
      result.forecastGenerated = true
      result.netPosition7d = forecast.next7Days.netPosition
      result.shortfallWarning = forecast.next7Days.shortfallWarning
      result.anomalyWarning = forecast.anomalyWarning
      totals.forecastsGenerated++
      if (forecast.next7Days.shortfallWarning) totals.shortfallsDetected++
      if (forecast.anomalyWarning) totals.anomaliesDetected++

      // 3. Detect invoice overdue patterns (publishes invoice.overdue_pattern events)
      const { detectInvoiceOverduePattern } = await import("@/lib/r6-backoffice/invoice-manager")
      const patterns = await detectInvoiceOverduePattern(tenant.id)
      result.overduePatterns = patterns.length
      totals.overduePatternsDetected += patterns.length

      // 4. Check compliance items due in 7 days → publishComplianceDeadlineApproaching
      const now = new Date()
      const sevenDaysFromNow = new Date(now.getTime() + 7 * 86400000)
      const dueItems = await db.r7ComplianceTracker.findMany({
        where: {
          tenantId: tenant.id,
          status: { not: "filed" },
          dueDate: { gte: now, lte: sevenDaysFromNow },
        },
        select: { id: true, complianceType: true, dueDate: true },
      }).catch(() => [])

      if (dueItems.length > 0) {
        const { publishComplianceDeadlineApproaching } = await import("@/lib/r6-backoffice/event-publishing")
        for (const item of dueItems) {
          const daysUntil = Math.ceil((item.dueDate.getTime() - now.getTime()) / 86400000)
          const severity = daysUntil <= 0 ? "critical" : daysUntil <= 3 ? "high" : "medium"
          await publishComplianceDeadlineApproaching(
            tenant.id,
            item.complianceType,
            item.dueDate.toISOString().slice(0, 10),
            daysUntil,
            severity,
          )
        }
        result.deadlinesApproaching = dueItems.length
        totals.deadlinesApproaching += dueItems.length
      }

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r6-cash-flow-forecast] tenant ${tenant.id} failed:`, err?.message || err)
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
