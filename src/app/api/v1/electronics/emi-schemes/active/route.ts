import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getActiveEmiScheme } from "@/lib/elec-erp/emi-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/emi-schemes/active ─────────────────────────────
// query: partnerCode, amount
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const partnerCode = sp.get("partnerCode")
  const amountRaw = sp.get("amount")
  if (!partnerCode || !amountRaw) {
    return errorResponse("partnerCode and amount are required", 400)
  }
  const amount = parseFloat(amountRaw)
  if (isNaN(amount) || amount <= 0) return errorResponse("amount must be a positive number", 400)
  try {
    const scheme = await getActiveEmiScheme(ctx.tenant.id, partnerCode, amount)
    return json({ scheme })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch active EMI scheme", 422)
  }
}
