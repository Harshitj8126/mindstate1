import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  getCustomerProfile,
  recalculateAllCustomers,
  type RecalculateResult,
} from "@/lib/customer-scoring"
import { getSegmentStats } from "@/lib/segmentation-engine"

// ─── GET /api/v1/customers/intelligence?customerId=... ───────────────────────
// Returns the full customer profile with all computed scores (LTV, churn risk,
// churn trend, health score, next-purchase prediction), recent orders,
// current segment, and memory facts (UserMemory rows).
//
// Query params:
//   - customerId: required — the customer to fetch the profile for.
//   - If no customerId is provided, returns the tenant-wide intelligence
//     summary (same as getCustomerIntelligence + segment stats).
//
// Auth: requires authenticated user with access to the tenant.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const customerId = req.nextUrl.searchParams.get("customerId")

  // ─── Tenant-wide intelligence summary ──────────────────────────────────
  // Used by the dashboard's CustomerIntelligenceCard. Combines the existing
  // getCustomerIntelligence rollup with the new segment-stats view.
  if (!customerId) {
    const [intelAgg, segStats] = await Promise.all([
      // Reuse the existing rollup from customer-intelligence.ts via dynamic
      // import (avoids a static cycle: customer-intelligence ↔ customer-scoring).
      import("@/lib/customer-intelligence").then((m) => m.getCustomerIntelligence(ctx.tenant.id)),
      getSegmentStats(ctx.tenant.id),
    ])

    return json({
      summary: {
        totalCustomers: intelAgg.totalCustomers,
        totalLTV: intelAgg.totalLTV,
        avgLTV: intelAgg.avgLTV,
        atRiskCount: intelAgg.atRiskCount,
        churnedCount: intelAgg.churnedCount,
        vipCount: intelAgg.vipCount,
        bySegment: intelAgg.bySegment,
        topCustomers: intelAgg.topCustomers,
        recentSignups: intelAgg.recentSignups,
        churnRate: segStats.totals.churnRate,
        avgChurnRisk: segStats.totals.avgChurnRisk,
      },
      segments: segStats.segments,
      totals: segStats.totals,
    })
  }

  // ─── Per-customer profile ──────────────────────────────────────────────
  // Verify the customer belongs to this tenant before returning profile data.
  const exists = await db.customer.findFirst({
    where: { id: customerId, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!exists) return errorResponse("Customer not found", 404)

  const profile = await getCustomerProfile(ctx.tenant.id, customerId)
  if (!profile) return errorResponse("Customer profile could not be computed", 500)

  return json({ profile })
}

// ─── POST /api/v1/customers/intelligence ────────────────────────────────────
// Triggers a full recompute of every customer's LTV, churn risk, next-purchase
// prediction, segment, and health score. Returns the per-customer results +
// aggregate counts. Intended for manual "Recompute now" buttons or for
// backfilling after a schema migration.
//
// Body (all optional):
//   - limit?: number     — cap on customers to process (default: no limit)
//   - batchSize?: number — internal batch size (default 50, max 200)
//
// Auth: requires authenticated user. The recompute is a heavy operation —
// we don't expose a tenant-scope bypass.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const limit = typeof body.limit === "number" ? Math.max(1, Math.min(body.limit, 5000)) : undefined
  const batchSize =
    typeof body.batchSize === "number" ? Math.max(5, Math.min(body.batchSize, 200)) : undefined

  let result: RecalculateResult
  try {
    result = await recalculateAllCustomers(ctx.tenant.id, { limit, batchSize })
  } catch (e: any) {
    return errorResponse(e?.message || "Recompute failed", 500)
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: "customer_recompute_manual",
      processed: result.processed,
      failed: result.failed,
      bySegment: result.bySegment,
      durationMs: result.durationMs,
    },
  }).catch(() => {})

  return json({
    processed: result.processed,
    failed: result.failed,
    total: result.total,
    bySegment: result.bySegment,
    durationMs: result.durationMs,
    // Only return the first 100 per-customer details to keep the response
    // payload small. Full details are available via the analytics event log.
    details: result.details.slice(0, 100),
  })
}
