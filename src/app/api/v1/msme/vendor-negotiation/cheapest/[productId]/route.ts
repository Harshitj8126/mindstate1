import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { suggestCheapestSource } from "@/lib/msme-erp/vendor-negotiation-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { productId } = await params
  try {
    const suggestion = await suggestCheapestSource(ctx.tenant.id, productId)
    if (!suggestion) return errorResponse("No purchase history for this product", 404)
    return json(suggestion)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to suggest cheapest source", 422)
  }
}
