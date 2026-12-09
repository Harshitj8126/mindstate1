// GET /api/v1/pharmacy/reports/expiry-writeoff
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getExpiryWriteOffReport } from "@/lib/pharmacy-erp/reports-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const startDate = url.searchParams.get("startDate") ? new Date(url.searchParams.get("startDate")!) : undefined
  const endDate = url.searchParams.get("endDate") ? new Date(url.searchParams.get("endDate")!) : undefined
  const report = await getExpiryWriteOffReport(ctx.tenant.id, { startDate, endDate })
  return json({ report })
}
