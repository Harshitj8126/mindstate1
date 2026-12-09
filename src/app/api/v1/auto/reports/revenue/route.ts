import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const sp = req.nextUrl.searchParams
  const from = sp.get("from")
  const to = sp.get("to")
  if (!from || !to) return errorResponse("'from' and 'to' query params are required (ISO date)", 422)
  try {
    const report = await svc.getRevenueReport(ctx.tenant.id, { from, to })
    return json(report)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
