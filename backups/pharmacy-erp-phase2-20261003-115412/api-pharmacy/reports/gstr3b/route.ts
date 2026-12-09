// GET /api/v1/pharmacy/reports/gstr3b
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getGSTR3BReport } from "@/lib/pharmacy-erp/reports-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const month = parseInt(url.searchParams.get("month") || "1", 10)
  const year = parseInt(url.searchParams.get("year") || String(new Date().getFullYear()), 10)
  const report = await getGSTR3BReport(ctx.tenant.id, month, year)
  return json({ report })
}
