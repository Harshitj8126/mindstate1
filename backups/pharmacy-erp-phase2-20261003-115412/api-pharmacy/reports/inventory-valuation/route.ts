// GET /api/v1/pharmacy/reports/inventory-valuation
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getInventoryValuationReport } from "@/lib/pharmacy-erp/reports-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const report = await getInventoryValuationReport(ctx.tenant.id)
  return json({ report })
}
