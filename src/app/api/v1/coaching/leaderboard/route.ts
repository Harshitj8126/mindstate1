import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getLeaderboard } from "@/lib/coaching-erp/leaderboard-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const scope = req.nextUrl.searchParams.get("scope") || "batch"
  const scopeId = req.nextUrl.searchParams.get("scopeId") || null
  const period = req.nextUrl.searchParams.get("period") || "monthly"
  try {
    const rows = await getLeaderboard(ctx.tenant.id, { scope, scopeId, period })
    return json({ rows })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to fetch leaderboard", 400)
  }
}
