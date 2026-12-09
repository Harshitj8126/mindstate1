import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBulkSuggestCheapestSources } from "@/lib/msme-erp/vendor-negotiation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const suggestions = await getBulkSuggestCheapestSources(ctx.tenant.id)
    return json({ suggestions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch bulk suggestions", 422)
  }
}
