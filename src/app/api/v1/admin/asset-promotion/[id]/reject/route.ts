// POST /api/v1/admin/asset-promotion/:id/reject
//
// Reject a pending_review promotion. Refunds the wallet (since Phase 3
// deducts at creation time + refunds on reject).
//
// Behavior:
//   1. Find the promotion. 404 / 403 same as approve.
//   2. If status != "pending_review" OR "approved" (not yet sent), return 422.
//   3. Flip status="rejected", reviewStatus="rejected", reviewReason=<reason>.
//   4. If costPaise > 0, refund the wallet (refundWalletForPromo).
//   5. Return { promotion: { id, status, reviewReason } }
//
// Auth: owner role.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { refundWalletForPromo } from "@/lib/asset-promotion-wallet"

export const runtime = "nodejs"
export const maxDuration = 30

const bodySchema = z.object({
  reason: z.string().min(1).max(500),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can reject promotions", 403)
  }

  const { id } = await params

  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse("Invalid JSON body", 422)
  }
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(`Invalid input: ${parsed.error.issues[0]?.message || "validation failed"}`, 422)
  }
  const { reason } = parsed.data

  try {
    const promotion = await db.assetPromotion.findUnique({
      where: { id },
      select: { id: true, tenantId: true, status: true, costPaise: true },
    })
    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)

    // Can reject pending_review (before human review) OR approved (not yet sent).
    // Can't reject a "sent" promo — the sends have already gone out.
    if (promotion.status === "sent" || promotion.status === "sending") {
      return errorResponse("Cannot reject a promotion that's already been sent.", 422)
    }
    if (promotion.status === "rejected") {
      return errorResponse("Promotion is already rejected", 422)
    }
    if (promotion.status === "cancelled") {
      return errorResponse("Promotion was cancelled by the business", 422)
    }

    // 1. Flip to rejected.
    await db.assetPromotion.update({
      where: { id },
      data: {
        status: "rejected",
        reviewStatus: "rejected",
        reviewReason: reason,
        reviewedBy: ctx.user.id,
        reviewedAt: new Date(),
      },
    })

    // 2. Refund the wallet if there was a cost (only paid promos have costPaise > 0).
    let newBalance = null
    if (promotion.costPaise > 0) {
      newBalance = await refundWalletForPromo(
        ctx.tenant.id,
        promotion.costPaise,
        id,
      )
    }

    return json({
      promotion: { id, status: "rejected", reviewReason: reason },
      refund: newBalance !== null ? { newBalancePaise: newBalance } : null,
    })
  } catch (err: any) {
    console.error("[admin/asset-promotion/:id/reject] failed:", err?.message || err)
    return errorResponse("Failed to reject promotion: " + (err?.message || "unknown error"), 500)
  }
}
