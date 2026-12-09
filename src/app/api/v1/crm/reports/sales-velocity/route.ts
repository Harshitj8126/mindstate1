import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getSalesVelocity } from "@/lib/real-estate-analytics"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/reports/sales-velocity?periodMonths=3
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const periodStr = req.nextUrl.searchParams.get("periodMonths")
  const periodMonths = periodStr ? Math.min(24, Math.max(1, parseInt(periodStr, 10) || 3)) : 3

  const report = await getSalesVelocity(ctx.tenant.id, periodMonths)
  return json({ periodMonths, ...report })
}
