import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTransfer } from "@/lib/restaurant-erp/transfer-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/transfers/[id] ────────────────────────────────────
// Get a single transfer record by its transferId (the suffix after
// "inventory_transfer:" in the CrmCommunicationLog subject).
export async function GET(
  req: NextRequest,
  ctxUrl: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const { id } = await ctxUrl.params
  const result = await getTransfer(ctx.tenant.id, id)
  if (!result.success) return errorResponse(result.error, 404)
  return json(result.data)
}
