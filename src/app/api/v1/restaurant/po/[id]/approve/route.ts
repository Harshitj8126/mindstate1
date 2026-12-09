import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approvePO } from "@/lib/restaurant-erp/po-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/restaurant/po/[id]/approve ────────────────────────────────
// Transition approval_pending → approved. Body: { approverUserId } (optional —
// falls back to ctx.user.id).
export async function POST(
  req: NextRequest,
  ctxUrl: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { id } = await ctxUrl.params
  const body = await req.json().catch(() => ({}))
  const approverUserId =
    (typeof body.approverUserId === "string" && body.approverUserId) ||
    ctx.user.id

  const result = await approvePO(ctx.tenant.id, id, approverUserId)
  if (!result.success) {
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    if (result.error.includes("cannot approve")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
