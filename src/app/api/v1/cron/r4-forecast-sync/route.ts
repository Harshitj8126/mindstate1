import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r4-forecast-sync?secret=R4_CRON_SECRET
//
// Runs hourly. For each tenant with R4 active:
//   1. Re-register event subscriptions (serverless cold-start fix)
//   2. Forecast demand for all products (7/14/30-day horizons)
//   3. Detect fast-mover spikes (last 7 days velocity > 2× 90-day average)
//   4. Optimize reorder points (when confidence > 0.5 AND difference > 20%)

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R4", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true },
  })

  // Re-register event subscriptions (serverless cold-start fix)
  try {
    const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
    initializeCrossRoleSubscriptions()
  } catch {}
  try {
    const { initializeR4EventSubscriptions } = await import("@/lib/r4-inventory/event-subscriptions")
    initializeR4EventSubscriptions()
  } catch {}

  let totals = {
    tenantsProcessed: 0,
    forecastsComputed: 0,
    reorderPointsOptimized: 0,
    fastMoverSpikesDetected: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Forecast demand for all products (3 horizons)
      try {
        const { forecastDemandForAllProducts } = await import("@/lib/r4-inventory/demand-forecaster")
        const f7 = await forecastDemandForAllProducts(tenant.id, 7)
        const f14 = await forecastDemandForAllProducts(tenant.id, 14)
        const f30 = await forecastDemandForAllProducts(tenant.id, 30)
        result.forecasts7d = f7.forecast
        result.forecasts14d = f14.forecast
        result.forecasts30d = f30.forecast
        totals.forecastsComputed += f7.forecast + f14.forecast + f30.forecast
      } catch {}

      // 2. Detect fast-mover spikes
      try {
        const { buildInventoryContext } = await import("@/lib/r4-inventory/inventory-context-builder")
        const { detectFastMoverSpike } = await import("@/lib/r4-inventory/opportunity-detector")
        const { generateAllProposals } = await import("@/lib/r4-inventory/proposal-generator")
        const ctx = await buildInventoryContext(tenant.id)
        const spikes = detectFastMoverSpike(ctx)
        if (spikes.length > 0) {
          await generateAllProposals(tenant.id, spikes)
          result.fastMoverSpikes = spikes.length
          totals.fastMoverSpikesDetected += spikes.length
        }
      } catch {}

      // 3. Optimize reorder points (when confidence > 0.5 AND difference > 20%)
      try {
        const { buildInventoryContext } = await import("@/lib/r4-inventory/inventory-context-builder")
        const { optimizeReorderPoint } = await import("@/lib/r4-inventory/reorder-point-optimizer")
        const { getStockLevels } = await import("@/lib/r4-inventory/vertical-dispatchers")
        const tenantRow = await db.tenant.findUnique({ where: { id: tenant.id }, select: { businessType: true } })
        if (tenantRow) {
          const stockLevels = await getStockLevels(tenant.id, tenantRow.businessType)
          let optimized = 0
          for (const item of stockLevels.slice(0, 50)) { // cap at 50 per hour to avoid overload
            const result = await optimizeReorderPoint(tenant.id, item.productId, item.productType)
            if (result && result.oldReorderLevel !== result.newReorderLevel) optimized++
          }
          result.reorderPointsOptimized = optimized
          totals.reorderPointsOptimized += optimized
        }
      } catch {}

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r4-forecast-sync] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R4_CRON_SECRET
  if (!expected) return NextResponse.json({ error: "R4_CRON_SECRET env var not set" }, { status: 401 })
  if (secret !== expected) return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  return runCron()
}

export async function POST(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R4_CRON_SECRET
  if (!expected) return NextResponse.json({ error: "R4_CRON_SECRET env var not set" }, { status: 401 })
  if (secret !== expected) return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  return runCron()
}
