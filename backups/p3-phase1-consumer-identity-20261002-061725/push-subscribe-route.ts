// POST /api/v1/asset/consumer/push-subscribe
//
// Called by the ASSET mobile app when it gets an FCM token (after
// FirebaseMessaging.instance.getToken()).
//
// Behavior:
//   1. Verify the Firebase ID token.
//   2. Find the consumer.
//   3. Upsert the AssetConsumerPushSubscription keyed by `endpoint` (FCM
//      token). If a row with this endpoint exists, mark isActive=true +
//      update lastUsedAt. Otherwise create a new row.
//   4. Deactivate other subscriptions for the SAME consumer + platform
//      (one active token per platform per consumer — FCM rotates tokens,
//      old ones should be deactivated).
//
// Request:  { firebaseIdToken: string, fcmToken: string, platform: "android"|"ios"|"web", appVersion?: string }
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
  platform: z.enum(["android", "ios", "web"]),
  appVersion: z.string().max(50).optional(),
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
  const { fcmToken, platform, appVersion } = parsed.data

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    // 1. Upsert the subscription keyed by endpoint.
    const existing = await db.assetConsumerPushSubscription.findUnique({
      where: { endpoint: fcmToken },
    })

    if (existing) {
      // Update: reactivate + refresh lastUsedAt + sync platform/appVersion
      // + consumerId (in case the same FCM token was re-issued to a
      // different consumer — edge case but possible after reinstall).
      await db.assetConsumerPushSubscription.update({
        where: { id: existing.id },
        data: {
          consumerId: ctx.consumer.id,
          platform,
          appVersion: appVersion ?? existing.appVersion,
          isActive: true,
          lastUsedAt: new Date(),
        },
      })
    } else {
      await db.assetConsumerPushSubscription.create({
        data: {
          consumerId: ctx.consumer.id,
          endpoint: fcmToken,
          platform,
          appVersion: appVersion || null,
          isActive: true,
          lastUsedAt: new Date(),
        },
      })
    }

    // 2. Deactivate OTHER subscriptions for the same consumer + platform
    //    (one active token per platform per consumer — FCM rotates tokens).
    //    We don't delete them — keep history + audit trail.
    await db.assetConsumerPushSubscription.updateMany({
      where: {
        consumerId: ctx.consumer.id,
        platform,
        endpoint: { not: fcmToken },
        isActive: true,
      },
      data: { isActive: false },
    })

    return json({ success: true })
  } catch (err: any) {
    console.error("[consumer/push-subscribe] failed:", err?.message || err, err?.stack)
    return errorResponse("Failed to subscribe to push: " + (err?.message || "unknown error"), 500)
  }
}
