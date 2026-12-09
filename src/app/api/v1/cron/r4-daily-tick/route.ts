import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildInventoryContext } from "@/lib/r4-inventory/inventory-context-builder"
import { detectAllOpportunities } from "@/lib/r4-inventory/opportunity-detector"
import { generateAllProposals } from "@/lib/r4-inventory/proposal-generator"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r4-daily-tick?secret=R4_CRON_SECRET
//
// Runs daily at 10 AM IST. For each tenant with AiEmployeeRoleConfig
// { roleId: "R4", isActive: true }:
//   1. Initialize R4 if not yet (idempotent — creates R4InventoryPreferences)
//   2. Re-register event bus subscriptions (serverless cold-start fix —
//      in-process EventEmitter loses subscribers on cold-starts)
//   3. Build inventory context (per-vertical dispatch)
//   4. Detect all opportunities (6 detectors in Phase 1A; 10 after Phase 2)
//   5. Filter suppressed detectors (Phase 5 will add shouldSuppressDetector;
//      Phase 1A is a no-op)
//   6. Generate proposals (with LLM-generated title + description)
//   7. Return aggregate totals
//
// Phase 1A proposals will be created with status="pending" + the approve route
// will succeed but routeExecution returns "Execution handler for type 'reorder'
// not implemented" — Phase 1B adds the actual PO/GRN execution.

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R4", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true },
  })

  let totals = {
    tenantsProcessed: 0,
    opportunitiesDetected: 0,
    proposalsGenerated: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Initialize R4 if not yet (idempotent)
      try {
        const { initializeR4OnActivation } = await import("@/lib/r4-inventory/initialization")
        const prefs = await db.r4InventoryPreferences.findUnique({ where: { tenantId: tenant.id } }).catch(() => null)
        if (!prefs) {
          await initializeR4OnActivation(tenant.id)
          result.initialized = true
        }
      } catch {}

      // 2. Re-register event bus subscriptions (idempotent — serverless cold-start fix)
      // Cross-role subscriptions (R4 publishes review.draft_ready → R7 subscribes)
      try {
        const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
        initializeCrossRoleSubscriptions()
      } catch {}
      // R4-specific subscriptions (Phase 1A stub — Phase 2 will add real subscribers)
      try {
        const { initializeR4EventSubscriptions } = await import("@/lib/r4-inventory/event-subscriptions")
        initializeR4EventSubscriptions()
      } catch {}

      // 3. Build inventory context (per-vertical dispatch)
      const ctx = await buildInventoryContext(tenant.id)
      result.stockLevelsCount = ctx.stockLevels.length
      result.expiringCount = ctx.expiringItems.length
      result.slowMovingCount = ctx.slowMovingItems.length
      result.overstockCount = ctx.overstockItems.length

      // Phase 5: Compute R4 preferences BEFORE detection (so suppression uses fresh data)
      try {
        const { computeR4Preferences } = await import("@/lib/r4-inventory/learning-service")
        await computeR4Preferences(tenant.id)
      } catch {}

      // Edge case: empty inventory — skip detection + log
      if (ctx.stockLevels.length === 0) {
        try {
          await db.aiActionLog.create({
            data: {
              tenantId: tenant.id,
              roleId: "R4",
              actionType: "no_inventory_data",
              behaviorMode: "predictive",
              authorityTier: "notify_only",
              reasoningTrace: JSON.stringify({
                itemType: "no_inventory",
                actionId: "skip_detection",
                businessType: ctx.businessType,
                timestamp: new Date().toISOString(),
              }),
              result: `No inventory items found for businessType ${ctx.businessType} — skipping detection`,
              duration: 0,
            },
          })
        } catch {}
        result.skipped = "no_inventory_data"
        totals.tenantsProcessed++
        tenantResults.push(result)
        continue
      }

      // 4. Detect all opportunities (10 generic detectors)
      const opportunities = await detectAllOpportunities(ctx)

      // P0 gap fix: Run vertical-specific detectors (PRD §3.5 Multi-Vertical-Specific Logic)
      try {
        if (ctx.businessType === "restaurant") {
          const { detectPerishableSameDayReorder, detectParLevelRedAlert } = await import("@/lib/r4-inventory/restaurant-extensions")
          const perishableOpps = await detectPerishableSameDayReorder(tenant.id)
          const parLevelOpps = await detectParLevelRedAlert(tenant.id)
          opportunities.push(...perishableOpps, ...parLevelOpps)
          result.verticalDetectors = { perishable: perishableOpps.length, parLevel: parLevelOpps.length }
        }
        if (ctx.businessType === "salon") {
          const { detectSlowMovingRetail } = await import("@/lib/r4-inventory/salon-extensions")
          const slowRetailOpps = await detectSlowMovingRetail(tenant.id, 60)
          opportunities.push(...slowRetailOpps)
          result.verticalDetectors = { slowMovingRetail: slowRetailOpps.length }
        }
      } catch (err: any) {
        console.warn(`[cron/r4-daily-tick] vertical detectors failed for ${ctx.businessType}:`, err?.message || err)
      }

      // 5. Phase 5: Filter out suppressed opportunities (learning service)
      // shouldSuppressDetector checks the R4InventoryPreferences.ignoredDetectors list +
      // the approval rate per detector type (< 10% over 5+ occurrences → suppress).
      try {
        const { shouldSuppressDetector } = await import("@/lib/r4-inventory/learning-service")
        const before = opportunities.length
        const suppressFlags = await Promise.all(
          opportunities.map((opp) => shouldSuppressDetector(tenant.id, opp.type).catch(() => false)),
        )
        const filtered = opportunities.filter((_, i) => !suppressFlags[i])
        result.opportunitiesSuppressed = before - filtered.length
        // Replace the opportunities array with the filtered one
        opportunities.length = 0
        opportunities.push(...filtered)
        if (result.opportunitiesSuppressed > 0) {
          // Log the suppression (Do Not #7)
          await db.aiActionLog.create({
            data: {
              tenantId: tenant.id,
              roleId: "R4",
              actionType: "detector_suppressed",
              behaviorMode: "predictive",
              authorityTier: "notify_only",
              reasoningTrace: JSON.stringify({ suppressedCount: result.opportunitiesSuppressed, timestamp: new Date().toISOString() }),
              result: `${result.opportunitiesSuppressed} opportunity(s) suppressed by learning service`,
              duration: 0,
            },
          }).catch(() => {})
        }
      } catch {}

      result.opportunitiesDetected = opportunities.length
      totals.opportunitiesDetected += opportunities.length
      totals.tenantsProcessed++

      // 6. Generate proposals (with LLM-generated title + description)
      if (opportunities.length > 0) {
        const { created, skipped } = await generateAllProposals(tenant.id, opportunities)
        result.proposalsCreated = created
        result.proposalsSkipped = skipped
        totals.proposalsGenerated += created
      }
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r4-daily-tick] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R4_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R4_CRON_SECRET env var not set — refusing to run the cron without auth. Set the env var (any random string) + pass ?secret=<value>." },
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
  const expected = process.env.R4_CRON_SECRET
  if (!expected) {
    return NextResponse.json(
      { error: "R4_CRON_SECRET env var not set — refusing to run the cron without auth." },
      { status: 401 },
    )
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}
