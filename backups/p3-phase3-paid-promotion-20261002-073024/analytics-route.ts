// GET /api/v1/asset/promotion/:id/analytics
//
// Full analytics for a sent promotion.
//
// Response: {
//   promotion: { ...full fields... },
//   stats: {
//     audienceSize, sentCount, deliveredCount, failedCount, cappedCount,
//     optedOutCount, clickCount, clickRate, inquiryCount, whatsappCount,
//     callCount, costPerClickPaise, costPerInquiryPaise,
//   },
// }
//
// inquiryCount = count of AssetInquiry rows for this tenant where the
// consumer's first click in the session was on this promotion. Phase 3 v1:
// the ASSET mobile app doesn't pass promoId on inquiry submission yet, so
// this will return "—" / 0 for now. Phase 4 will add the attribution link.
//
// whatsappCount + callCount = derived from AssetPromotionClick where
// ctaType="order_whatsapp" or ctaType="call_now".
//
// Auth: business JWT via getAuthContext. 403 if requesting tenant doesn't
// own the promotion.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getPromotionStats, hashConsumerIdForDisplay } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const { id } = await params

  try {
    const promotion = await db.assetPromotion.findUnique({
      where: { id },
      select: {
        id: true, tenantId: true, objective: true, audienceType: true, audienceSize: true,
        title: true, body: true, imageUrl: true, ctaType: true, ctaUrl: true, status: true,
        scheduledAt: true, sentAt: true, costPaise: true, reviewStatus: true, createdAt: true,
      },
    })
    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)

    const stats = await getPromotionStats(id)

    // Compute conversion stats from clicks (whatsapp/call CTA clicks).
    const clickGroups = await db.assetPromotionClick.groupBy({
      by: ["ctaType"],
      where: { promotionId: id },
      _count: { ctaType: true },
    })
    let whatsappCount = 0, callCount = 0
    for (const g of clickGroups) {
      if (g.ctaType === "order_whatsapp") whatsappCount = g._count.ctaType
      if (g.ctaType === "call_now") callCount = g._count.ctaType
    }

    // inquiryCount — Phase 3 v1: 0 (attribution not yet wired from the ASSET
    // mobile app's inquiry submission flow). Phase 4 will add this when the
    // ASSET team passes promoId on inquiry submissions.
    const inquiryCount = 0

    const costPerClickPaise = stats.clicked > 0 ? Math.round(promotion.costPaise / stats.clicked) : 0
    const costPerInquiryPaise = inquiryCount > 0 ? Math.round(promotion.costPaise / inquiryCount) : 0

    return json({
      promotion: {
        ...promotion,
        // Don't expose tenantId in the response body (already in the auth ctx).
        tenantId: undefined,
      },
      stats: {
        audienceSize: stats.audienceSize,
        sentCount: stats.sent,
        deliveredCount: stats.delivered,
        failedCount: stats.failed,
        cappedCount: stats.capped,
        optedOutCount: stats.optedOut,
        clickCount: stats.clicked,
        clickRate: stats.clickRate,
        inquiryCount,
        whatsappCount,
        callCount,
        costPerClickPaise,
        costPerInquiryPaise,
      },
    })
  } catch (err: any) {
    console.error("[asset/promotion/:id/analytics] failed:", err?.message || err)
    return errorResponse("Failed to fetch analytics", 500)
  }
}
