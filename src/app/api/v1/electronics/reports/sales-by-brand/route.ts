import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getSalesByBrand } from "@/lib/elec-erp/reports-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/reports/sales-by-brand ────────────────────────
// query: dateRange (dateFrom, dateTo)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const dateFrom = req.nextUrl.searchParams.get("dateFrom")
  const dateTo = req.nextUrl.searchParams.get("dateTo")
  try {
    const result = await getSalesByBrand(ctx.tenant.id, {
      from: dateFrom ? new Date(dateFrom) : undefined,
      to: dateTo ? new Date(dateTo) : undefined,
    })
    return json({ byBrand: result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch sales by brand", 422)
  }
}
