import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getRevenueDashboard } from "@/lib/salon-revenue"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/revenue?kind=week|month&offset=0|-1|-2...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const kind = (req.nextUrl.searchParams.get("kind") || "week") as "week" | "month"
  const offset = Number(req.nextUrl.searchParams.get("offset") || "0")
  if (!["week", "month"].includes(kind)) return errorResponse("kind must be week or month", 422)

  const dashboard = await getRevenueDashboard(ctx.tenant.id, kind, offset)
  return json({ dashboard })
}
