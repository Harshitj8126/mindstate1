import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r6-daily-tick?secret=R6_CRON_SECRET
//
// Runs daily at 9 AM IST. For each tenant with AiEmployeeRoleConfig
// { roleId: "R6", isActive: true }:
//   1. Initialize R6 for newly-activated tenants (idempotent)
//   2. Re-register event bus subscriptions on EVERY cron invocation (serverless cold-start fix)
//   3. buildR6BackOfficeContext(tenantId)
//   4. detectAllBackOfficeOpportunities(ctx) — 6 Phase 1A detectors
//   5. generateAllProposals(tenantId, opportunities)
//   6. Update lastDailyReportAt on R6BackOfficePreferences

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: { aiRoleConfigs: { some: { roleId: "R6", isActive: true } }, status: "active" },
    select: { id: true, name: true, businessType: true },
  })

  let totals = { tenantsProcessed: 0, opportunitiesDetected: 0, proposalsGenerated: 0, errors: 0 }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Initialize R6 for newly-activated tenants (idempotent)
      try {
        const prefs = await db.r6BackOfficePreferences
          .findUnique({ where: { tenantId: tenant.id } })
          .catch(() => null)
        if (!prefs) {
          const { initializeR6OnActivation } = await import("@/lib/r6-backoffice/initialization")
          await initializeR6OnActivation(tenant.id)
          result.initialized = true
        }
      } catch {}

      // 2. Re-register event bus subscriptions on EVERY cron invocation
      try {
        const { initializeR6EventSubscriptions } = await import("@/lib/r6-backoffice/event-subscriptions")
        initializeR6EventSubscriptions()
      } catch {}
      try {
        const { initializeR4EventSubscriptions } = await import("@/lib/r4-inventory/event-subscriptions")
        initializeR4EventSubscriptions()
      } catch {}
      try {
        const { initializeR5EventSubscriptions } = await import("@/lib/r5-marketer/event-subscriptions")
        initializeR5EventSubscriptions()
      } catch {}
      try {
        const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
        initializeCrossRoleSubscriptions()
      } catch {}

      // 3. Build context
      const { buildR6BackOfficeContext } = await import("@/lib/r6-backoffice/context-builder")
      const ctx = await buildR6BackOfficeContext(tenant.id)

      // 4. Detect opportunities (6 Phase 1A detectors)
      const { detectAllBackOfficeOpportunities } = await import("@/lib/r6-backoffice/opportunity-detector")
      let opportunities = await detectAllBackOfficeOpportunities(ctx)
      result.opportunitiesDetected = opportunities.length
      totals.opportunitiesDetected += opportunities.length

      // 5. Generate proposals
      if (opportunities.length > 0) {
        const { generateAllProposals } = await import("@/lib/r6-backoffice/proposal-generator")
        const { created, skipped } = await generateAllProposals(tenant.id, opportunities)
        result.proposalsCreated = created
        result.proposalsSkipped = skipped
        totals.proposalsGenerated += created
      }

      // 6. Update lastDailyReportAt
      try {
        await db.r6BackOfficePreferences.update({
          where: { tenantId: tenant.id },
          data: { lastDailyReportAt: new Date() },
        })
      } catch {}

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r6-daily-tick] tenant ${tenant.id} failed:`, err?.message || err)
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
