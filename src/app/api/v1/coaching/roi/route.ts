// src/app/api/v1/coaching/roi/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET /api/v1/coaching/roi?fromDate=...&toDate=...  — coaching ROI dashboard
// Returns: per-role + totals + multiple + monthly trend + top-5 actions

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  getCoachingRoiMetrics,
  getMonthlyTrend,
  getTopActionsByRoi,
} from "@/lib/coaching-erp/roi-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const monthsParam = req.nextUrl.searchParams.get("months")
  const months = monthsParam ? Number(monthsParam) : 12

  try {
    const [metrics, monthlyTrend, topActions] = await Promise.all([
      getCoachingRoiMetrics(ctx.tenant.id, { fromDate, toDate }),
      getMonthlyTrend(ctx.tenant.id, months),
      getTopActionsByRoi(ctx.tenant.id, { fromDate, toDate }, 5),
    ])
    return json({ metrics, monthlyTrend, topActions })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to compute ROI", 422)
  }
}
