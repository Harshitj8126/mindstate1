// POST /api/v1/asset/consumer/push-unsubscribe
//
// Called when the consumer revokes notification permission or uninstalls.
//
// Behavior: marks the matching AssetConsumerPushSubscription as isActive=false.
//
// Request:  { firebaseIdToken: string, fcmToken: string }
// Response: { success: true }
//
// Auth: Bearer <firebaseIdToken> in the Authorization header OR in the body.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getAssetConsumerFromRequest } from "@/lib/asset-consumer-auth"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

const bodySchema = z.object({
  firebaseIdToken: z.string().min(10),
  fcmToken: z.string().min(10).max(500),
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
  const { fcmToken } = parsed.data

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    // Mark the subscription as inactive. We only deactivate subscriptions
    // that belong to this consumer — protects against a consumer trying to
    // deactivate another consumer's token (defense-in-depth; the token is
    // unique per device so it shouldn't be an issue, but be defensive).
    await db.assetConsumerPushSubscription.updateMany({
      where: {
        consumerId: ctx.consumer.id,
        endpoint: fcmToken,
      },
      data: { isActive: false },
    })

    return json({ success: true })
  } catch (err: any) {
    console.error("[consumer/push-unsubscribe] failed:", err?.message || err)
    return errorResponse("Failed to unsubscribe from push", 500)
  }
}
