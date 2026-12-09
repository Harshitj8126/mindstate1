import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBrandServiceStats } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/brand-service-requests/stats ─────────────────────
// Query: dateFrom, dateTo
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const stats = await getBrandServiceStats(ctx.tenant.id, (dateFrom || dateTo)
      ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
      : undefined)
    return json({ stats })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute brand service stats", 422)
  }
}
