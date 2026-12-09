import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { sendPO } from "@/lib/restaurant-erp/po-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/restaurant/po/[id]/send ────────────────────────────────────
// Transition approved → sent. Stubbed — logs the email/WhatsApp that would
// be sent to the vendor.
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
  const result = await sendPO(ctx.tenant.id, id)
  if (!result.success) {
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    if (result.error.includes("must be")) return errorResponse(result.error, 409)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
