import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { refreshLeaderboard } from "@/lib/coaching-erp/leaderboard-service"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.scope || !body.period || !body.periodStart || !body.periodEnd) {
    return errorResponse("scope, period, periodStart, periodEnd are required", 422)
  }
  try {
    const result = await refreshLeaderboard(ctx.tenant.id, {
      scope: body.scope,
      scopeId: body.scopeId ?? null,
      period: body.period,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to refresh leaderboard", 400)
  }
}
