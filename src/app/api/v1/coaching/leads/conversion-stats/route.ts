import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getConversionStats } from "@/lib/coaching-erp/lead-service"

// ─── GET /api/v1/coaching/leads/conversion-stats ────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const stats = await getConversionStats(ctx.tenant.id, { fromDate, toDate })
  return json(stats)
}
