// POST /api/v1/asset/promotion/:id/cancel
//
// Cancel a scheduled or in-flight promotion. Cannot cancel a "sent" promotion
// (the sends have already gone out).
//
// Returns: { promotion: { id, status: "cancelled" } }
//
// Auth: business JWT. Only the owning tenant can cancel (403 otherwise).

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const { id } = await params

  try {
    const promotion = await db.assetPromotion.findUnique({
      where: { id },
      select: { id: true, tenantId: true, status: true },
    })

    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)

    if (promotion.status === "sent" || promotion.status === "sending") {
      return errorResponse("Cannot cancel a promotion that's already been sent or is being sent.", 422)
    }
    if (promotion.status === "cancelled") {
      return errorResponse("Promotion is already cancelled", 422)
    }

    await db.assetPromotion.update({
      where: { id },
      data: { status: "cancelled" },
    })

    return json({ promotion: { id, status: "cancelled" } })
  } catch (err: any) {
    console.error("[asset/promotion/:id/cancel] failed:", err?.message || err)
    return errorResponse("Failed to cancel promotion", 500)
  }
}
