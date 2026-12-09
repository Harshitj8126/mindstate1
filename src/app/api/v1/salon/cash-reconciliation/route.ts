import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getDailyCashReconciliation } from "@/lib/salon-billing"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/cash-reconciliation?date=YYYY-MM-DD&actualClosingCash=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const date = req.nextUrl.searchParams.get("date") || new Date().toISOString().slice(0, 10)
  const actualClosingCash = req.nextUrl.searchParams.get("actualClosingCash")
  const actual = actualClosingCash != null ? Number(actualClosingCash) : undefined

  const result = await getDailyCashReconciliation(ctx.tenant.id, new Date(date), actual)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ reconciliation: result.data })
}
