import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAllKhataAnalytics } from "@/lib/kirana/khata-analytics-service"

// ─── GET /api/v1/kirana/khata/analytics ─────────────────────────────────────
// Returns the full khata analytics bundle: overview summary cards + aging
// buckets + top holders + monthly trend + collection rate. Used by the
// dashboard's Overview + Analytics sub-tabs.
//
// Query params (all optional):
//   - billingPeriod: string (YYYY-MM) — the month for the overview + collection
//     rate. Defaults to the current month.
//   - months: number — how many months to include in the monthly trend. Default
//     12, max 24.
//   - topHoldersLimit: number — how many top holders to return. Default 10,
//     max 50.
//
// Returns: { overview, aging, topHolders, monthlyTrend, collectionRate }
//
// Critical Do Not:
//   1. Do NOT show analytics for non-retail tenants — the route gates on
//      businessType === "retail" (403 if not).
//   2. Do NOT leak one customer's khata data — all values are aggregates
//      (the topHolders array is intentionally public — it's the same data
//      the owner can see in the Khata Holders sub-tab; the analytics don't
//      include any data that isn't already visible to the authenticated
//      owner).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  const params = req.nextUrl.searchParams
  const billingPeriod = params.get("billingPeriod") || undefined
  const months = params.get("months") ? Number(params.get("months")) : undefined
  const topHoldersLimit = params.get("topHoldersLimit") ? Number(params.get("topHoldersLimit")) : undefined

  try {
    const result = await getAllKhataAnalytics({
      tenantId: ctx.tenant.id,
      billingPeriod,
      months,
      topHoldersLimit,
    })
    return json(result)
  } catch (err: any) {
    const msg = err?.message || "Failed to fetch khata analytics"
    if (/Invalid billingPeriod/i.test(msg)) return errorResponse(msg, 422)
    return errorResponse(msg, 500)
  }
}
