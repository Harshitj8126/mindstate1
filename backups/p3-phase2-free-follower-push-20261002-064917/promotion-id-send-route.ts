// POST /api/v1/asset/promotion/:id/send
//
// Send a draft/scheduled promotion immediately. Flips status to "approved"
// + calls sendAssetPromotion.
//
// Returns: { promotion: { id, status, sentAt }, sendResult: { sent, failed, capped, optedOut, total } }
//
// Auth: business JWT. Only the owning tenant can send (403 otherwise).
// Cannot send a promotion that's already in "sent" / "sending" / "cancelled"
// status (422).

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { sendAssetPromotion } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 60  // up to 1 minute for large audiences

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
      select: { id: true, tenantId: true, status: true, audienceType: true },
    })

    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)

    if (promotion.status === "sent" || promotion.status === "sending") {
      return errorResponse("Promotion is already sent or being sent", 422)
    }
    if (promotion.status === "cancelled") {
      return errorResponse("Cannot send a cancelled promotion. Duplicate it instead.", 422)
    }

    // Flip status to "approved" (Phase 2: no moderation — auto-approve).
    // If status was "approved" already (e.g. schedule-now case), this is a no-op.
    if (promotion.status !== "approved") {
      await db.assetPromotion.update({
        where: { id },
        data: { status: "approved" },
      })
    }

    // Send.
    const sendResult = await sendAssetPromotion(id)

    // Re-read the row to get the final status + sentAt.
    const updated = await db.assetPromotion.findUnique({
      where: { id },
      select: { id: true, status: true, sentAt: true },
    })

    return json({
      promotion: updated,
      sendResult,
    })
  } catch (err: any) {
    console.error("[asset/promotion/:id/send] failed:", err?.message || err)
    return errorResponse("Failed to send promotion: " + (err?.message || "unknown error"), 500)
  }
}
