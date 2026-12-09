import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  reconcileAggregatorPayout,
  listReconciliations,
} from "@/lib/restaurant-erp/aggregator-service"
import type { AggregatorPlatform } from "@/lib/restaurant-erp/order-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/aggregator/reconcile ────────────────────────────
// Reconcile an aggregator's payout statement against the tenant's own order records.
const reconcileSchema = z.object({
  platform: z.enum(["zomato", "swiggy", "magicpin", "own"]),
  periodStart: z.string(), // ISO date
  periodEnd: z.string(), // ISO date
  payoutStatement: z.object({
    grossSales: z.number(),
    commissionAmount: z.number(),
    taxesCollectedByAggregator: z.number(),
    netPayoutExpected: z.number(),
    payoutRef: z.string().optional(),
    payoutReceivedAt: z.string().optional(),
    payoutAmount: z.number().optional(),
  }),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = reconcileSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const periodStart = new Date(parsed.data.periodStart)
  const periodEnd = new Date(parsed.data.periodEnd)
  if (isNaN(periodStart.getTime()) || isNaN(periodEnd.getTime())) {
    return errorResponse("periodStart / periodEnd must be valid ISO dates", 422)
  }
  if (periodEnd < periodStart) {
    return errorResponse("periodEnd must be after periodStart", 422)
  }

  const result = await reconcileAggregatorPayout(
    ctx.tenant.id,
    parsed.data.platform as AggregatorPlatform,
    periodStart,
    periodEnd,
    parsed.data.payoutStatement,
  )
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 201)
}

// ─── GET /api/v1/restaurant/aggregator/reconcile ──────────────────────────────
// List reconciliations for this tenant. Query params: ?platform= &status= &limit= &offset=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const sp = req.nextUrl.searchParams
  const result = await listReconciliations(ctx.tenant.id, {
    platform: sp.get("platform") || undefined,
    status: sp.get("status") || undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : undefined,
    offset: sp.get("offset") ? Number(sp.get("offset")) : undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 200)
}
