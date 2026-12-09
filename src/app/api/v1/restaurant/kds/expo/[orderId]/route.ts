import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getExpoView } from "@/lib/restaurant-erp/kds-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/restaurant/kds/expo/[orderId]
// PRD §6.2 — consolidation view for a single order across all stations.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { orderId } = await params

  const result = await getExpoView(ctx.tenant.id, orderId)
  if (!result.success) return errorResponse(result.error, 404)
  return json(result.data)
}
