import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getGstReport } from "@/lib/elec-erp/gst-billing-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/gst/report ──────────────────────────────────────
// getGstReport (query: month, fy)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const monthRaw = sp.get("month")
  const fy = sp.get("fy")
  if (!monthRaw || !fy) return errorResponse("month and fy are required (e.g. month=4, fy=2026-27)", 400)
  const month = parseInt(monthRaw, 10)
  if (isNaN(month) || month < 1 || month > 12) return errorResponse("month must be 1-12", 400)
  try {
    const report = await getGstReport(ctx.tenant.id, month, fy)
    return json({ report })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch GST report", 422)
  }
}
