import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getFunnelReport } from "@/lib/real-estate-analytics"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/reports/funnel — lead funnel + conversion rate
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const report = await getFunnelReport(ctx.tenant.id)
  return json(report)
}
