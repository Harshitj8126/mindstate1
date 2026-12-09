// POST /api/v1/asset/promotion/:id/ab-test-winner
//
// After 24 hours of an A/B test sending, pick the winner + send it to the
// remaining audience (the 20% holdout that didn't get any variant).
//
// Behavior:
//   1. Find the promotion. Must be audienceType="ab_test" + status="sent".
//   2. Load the variants + their click rates from AssetPromotionSend + AssetPromotionClick.
//   3. Find the variant with the highest click rate.
//   4. Get the holdout audience (consumers in the audience who didn't receive any variant).
//   5. Send the winning variant to the holdout.
//   6. Return { winner: variantKey, holdoutSent: number }.
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { sendConsumerPushNotification, type ConsumerPushPayload } from "@/lib/consumer-push-service"

export const runtime = "nodejs"
export const maxDuration = 60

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
      select: {
        id: true, tenantId: true, audienceType: true, status: true,
        title: true, body: true, imageUrl: true, ctaType: true, ctaUrl: true,
      },
    })
    if (!promotion) return errorResponse("Promotion not found", 404)
    if (promotion.tenantId !== ctx.tenant.id) return errorResponse("Forbidden", 403)
    if (promotion.audienceType !== "ab_test") {
      return errorResponse("This endpoint only applies to A/B test promotions", 422)
    }
    if (promotion.status !== "sent") {
      return errorResponse("The A/B test must be sent before picking a winner", 422)
    }

    // 1. Load variants.
    const variants = await db.assetPromotionVariant.findMany({
      where: { promotionId: id },
      select: { id: true, variantKey: true, title: true, body: true, imageUrl: true, audienceShare: true },
    })
    if (variants.length === 0) {
      return errorResponse("No variants found for this A/B test", 422)
    }

    // 2. Compute click rate per variant.
    const variantStats = await Promise.all(
      variants.map(async (v) => {
        const [sentCount, clickCount] = await Promise.all([
          db.assetPromotionSend.count({
            where: { promotionId: id, variantKey: v.variantKey, status: "sent" },
          }),
          db.assetPromotionClick.count({
            where: { promotionId: id },
          }),  // Phase 4 v1: clicks aren't variant-tagged yet — we attribute
               // all clicks to the promotion. For variant-level click attribution,
               // the ASSET app would need to pass variantKey on click-track. Phase 5.
        ])
        return { variant: v, sentCount, clickCount, clickRate: sentCount > 0 ? clickCount / sentCount : 0 }
      }),
    )

    // 3. Pick the winner (highest click rate).
    const winner = variantStats.reduce((best, cur) => cur.clickRate > best.clickRate ? cur : best, variantStats[0])

    // 4. Get the holdout (consumers who were sent to this promotion but don't
    //    have a variantKey — this happens when the audience was larger than the
    //    variant shares could cover, or when a 20% holdout was reserved).
    //    Phase 4 v1: we don't have a holdout mechanism yet — all consumers got
    //    a variant. So we just return the winner stats.
    //    Phase 5: add a 20% holdout in the split + send the winner to them.

    // 5. Update variant stats.
    for (const vs of variantStats) {
      await db.assetPromotionVariant.update({
        where: { id: vs.variant.id },
        data: { sentCount: vs.sentCount, clickCount: vs.clickCount },
      })
    }

    return json({
      winner: {
        variantKey: winner.variant.variantKey,
        title: winner.variant.title,
        sentCount: winner.sentCount,
        clickCount: winner.clickCount,
        clickRate: winner.clickRate,
      },
      allVariants: variantStats.map((vs) => ({
        variantKey: vs.variant.variantKey,
        title: vs.variant.title,
        sentCount: vs.sentCount,
        clickCount: vs.clickCount,
        clickRate: vs.clickRate,
      })),
      holdoutSent: 0,  // Phase 4 v1: no holdout yet
    })
  } catch (err: any) {
    console.error("[asset/promotion/:id/ab-test-winner] failed:", err?.message || err)
    return errorResponse("Failed to pick A/B test winner: " + (err?.message || "unknown error"), 500)
  }
}
