import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGstReport } from "@/lib/invoice-engine"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/gst-report?from=YYYY-MM-DD&to=YYYY-MM-DD
// Returns GSTR-1 export: summary + B2B + B2C + HSN summary
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")
  if (!from || !to) return errorResponse("from and to are required (YYYY-MM-DD)", 422)

  const result = await getGstReport(ctx.tenant.id, new Date(from), new Date(to))
  if (!result.success) return errorResponse(result.error, 400)
  return json({ report: result.data, period: { from, to } })
}
