import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGstReport } from "@/lib/salon-billing"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/salon/gst-report?from=YYYY-MM-DD&to=YYYY-MM-DD
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")
  const salonGstin = req.nextUrl.searchParams.get("gstin") || undefined
  if (!from || !to) return errorResponse("from and to are required (YYYY-MM-DD)", 422)

  const result = await getGstReport(ctx.tenant.id, new Date(from), new Date(to), salonGstin)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ report: result.data })
}
