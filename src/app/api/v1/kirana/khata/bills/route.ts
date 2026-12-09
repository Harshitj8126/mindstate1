import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listBills, type ListBillsFilters } from "@/lib/kirana/khata-billing-service"

// ─── GET /api/v1/kirana/khata/bills ─────────────────────────────────────────
// Owner-facing paginated list of KhataBill rows for the dashboard's "Bills"
// sub-tab. Filters by billingPeriod, status, customerId.
//
// Query params (all optional):
//   - billingPeriod: string (YYYY-MM) — e.g. "2026-09"
//   - status: string — sent|paid|partial|overdue
//   - customerId: string — filter by customer
//   - limit: number (default 50, max 200)
//   - offset: number (default 0)
//
// Returns: { bills: KhataBillRow[], total: number } — sorted by
// billingPeriod DESC (most recent first) + billNumber ASC.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  const params = req.nextUrl.searchParams
  const filters: ListBillsFilters = {}
  if (params.get("billingPeriod")) filters.billingPeriod = params.get("billingPeriod")!
  if (params.get("status")) filters.status = params.get("status")!
  if (params.get("customerId")) filters.customerId = params.get("customerId")!
  if (params.get("limit")) filters.limit = Number(params.get("limit"))
  if (params.get("offset")) filters.offset = Number(params.get("offset"))

  try {
    const result = await listBills({ tenantId: ctx.tenant.id, filters })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch bills", 500)
  }
}
