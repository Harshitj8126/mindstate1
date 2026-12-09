// POST /api/v1/admin/asset-promotion/:id/approve
//
// Approve a pending_review promotion. The wallet was already debited at
// creation time (Phase 3 design decision: deduct immediately + refund on
// reject) — so approval just flips the status + triggers the send if the
// promotion is scheduled-now.
//
// After approval, re-check the tenant's trusted status (5 approved promos
// → trusted).
//
// Behavior:
//   1. Find the promotion. 404 if not found. 403 if not owned by this tenant.
//   2. If status != "pending_review", return 422 (can only approve pending).
//   3. Flip status="approved", reviewStatus="approved", reviewedBy=<admin>,
//      reviewedAt=now().
//   4. Refresh the tenant's trusted status (refreshTenantTrustedStatus).
//   5. If scheduledAt is now/past, trigger sendAssetPromotion.
//   6. Return { promotion: { id, status, sentAt? }, sendResult? }
//
// Auth: owner role.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { sendAssetPromotion, refreshTenantTrustedStatus } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 60

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can approve promotions", 403)
  }

  const { id } = await params

  try {
    const promotion = await db.assetPromotion.findUnique({
      where: { id },
      select: { id: true, tenantId: true, status: true, scheduledAt: true },
    })
    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)
    if (promotion.status !== "pending_review") {
      return errorResponse(`Promotion is in '${promotion.status}' state — can only approve 'pending_review'`, 422)
    }

    // 1. Flip to approved.
    await db.assetPromotion.update({
      where: { id },
      data: {
        status: "approved",
        reviewStatus: "approved",
        reviewedBy: ctx.user.id,
        reviewedAt: new Date(),
      },
    })

    // 2. Refresh trusted status (5 approved → trusted).
    await refreshTenantTrustedStatus(ctx.tenant.id)

    // 3. If scheduled-now, send immediately.
    let sendResult = null
    const isScheduledNow = !promotion.scheduledAt || promotion.scheduledAt.getTime() <= Date.now()
    if (isScheduledNow) {
      try {
        sendResult = await sendAssetPromotion(id)
      } catch (err: any) {
        console.error("[admin/asset-promotion/:id/approve] send failed:", err?.message || err)
        sendResult = { error: err?.message || "Send failed after approval" }
      }
    }

    const updated = await db.assetPromotion.findUnique({
      where: { id },
      select: { id: true, status: true, sentAt: true },
    })

    return json({ promotion: updated, sendResult })
  } catch (err: any) {
    console.error("[admin/asset-promotion/:id/approve] failed:", err?.message || err)
    return errorResponse("Failed to approve promotion: " + (err?.message || "unknown error"), 500)
  }
}
