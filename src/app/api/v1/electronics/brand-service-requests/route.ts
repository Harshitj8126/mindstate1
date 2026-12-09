import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { listBrandServiceRequests } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/brand-service-requests ───────────────────────────
// list (filter: brandConfigId, status, dateFrom, dateTo, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const result = await listBrandServiceRequests(ctx.tenant.id, {
      brandConfigId: sp.get("brandConfigId") || undefined,
      status: sp.get("status") || undefined,
      dateRange: (dateFrom || dateTo)
        ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list brand service requests", 422)
  }
}
