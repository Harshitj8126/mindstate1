import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getReorderRecommendations } from "@/lib/pharmacy-erp/forecast-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const recs = await getReorderRecommendations(ctx.tenant.id)
    return json({ recommendations: recs })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch reorder recommendations", 422)
  }
}
