import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCommissionReport as onsitegoReport } from "@/lib/elec-erp/onsitego-service"
import { getCommissionReport as gowarrantyReport } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ext-warranty-sales/commission-report ─────────────
// Query: dateFrom, dateTo, partnerCode. Dispatches based on partnerCode.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  const partnerCode = (sp.get("partnerCode") || "ONSITEGO").toUpperCase()
  if (!dateFrom || !dateTo) return errorResponse("dateFrom and dateTo are required", 422)
  try {
    const dateRange = { from: new Date(dateFrom), to: new Date(dateTo) }
    const result =
      partnerCode === "ONSITEGO"
        ? await onsitegoReport(ctx.tenant.id, dateRange)
        : partnerCode === "GOWARRANTY"
          ? await gowarrantyReport(ctx.tenant.id, dateRange)
          : null
    if (!result) return errorResponse(`Unsupported partnerCode: ${partnerCode}`, 422)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch commission report", 422)
  }
}
