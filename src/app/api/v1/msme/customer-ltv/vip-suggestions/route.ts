import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getVipSuggestions } from "@/lib/msme-erp/customer-ltv-recompute-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const suggestions = await getVipSuggestions(ctx.tenant.id)
    return json({ suggestions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch VIP suggestions", 422)
  }
}
