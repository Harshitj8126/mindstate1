// POST /api/v1/asset/promotion/click-track
//
// Called by the ASSET mobile app when a consumer taps a promotion
// notification. NOT business-auth-gated — this is a consumer-side call
// authenticated via the Firebase ID token.
//
// Idempotent: if an AssetPromotionClick row already exists for this
// promotion + consumer in the last hour, we don't create a duplicate.
// (We use a 1-hour de-dupe window so a consumer who opens the promotion,
// closes it, then opens it again doesn't double-count.)
//
// Request:  { promotionId: string, firebaseIdToken: string, ctaType: string }
// Response: { success: true, clickId?: string }
//   - clickId is the new row's ID. Null if the click was de-duped (already
//     counted in the last hour).
//
// Auth: consumer Firebase ID token via getAssetConsumerFromRequest.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getAssetConsumerFromRequest } from "@/lib/asset-consumer-auth"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

const bodySchema = z.object({
  promotionId: z.string().min(1).max(100),
  firebaseIdToken: z.string().min(10),
  ctaType: z.string().min(1).max(50),
})

export async function POST(req: NextRequest) {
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
  const { promotionId, ctaType } = parsed.data

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    // Verify the promotion exists (don't leak its existence to a consumer who
    // doesn't own it — return 404 for "not found" so a malicious consumer
    // can't probe arbitrary promotion IDs).
    const promotion = await db.assetPromotion.findUnique({
      where: { id: promotionId },
      select: { id: true },
    })
    if (!promotion) return errorResponse("Promotion not found", 404)

    // Idempotency check: any click for this promotion + consumer in the last hour?
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
    const existing = await db.assetPromotionClick.findFirst({
      where: {
        promotionId,
        consumerId: ctx.consumer.id,
        clickedAt: { gte: oneHourAgo },
      },
      select: { id: true },
    })
    if (existing) {
      // Idempotent — don't create a duplicate click. Return success without
      // a clickId so the caller knows it was de-duped.
      return json({ success: true, clickId: null, deduped: true })
    }

    // Create the click row.
    const click = await db.assetPromotionClick.create({
      data: {
        promotionId,
        consumerId: ctx.consumer.id,
        ctaType,
      },
      select: { id: true },
    })

    return json({ success: true, clickId: click.id, deduped: false })
  } catch (err: any) {
    console.error("[asset/promotion/click-track] failed:", err?.message || err)
    return errorResponse("Failed to track click", 500)
  }
}
