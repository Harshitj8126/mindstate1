// POST /api/v1/asset/consumer/test-push
//
// DEV-ONLY route. Sends a test push notification to the authenticated
// consumer's devices. Useful for the ASSET mobile app team to verify
// the push pipeline end-to-end without needing a real promotion.
//
// When firebase-admin isn't configured (dev mode), the push is logged to
// console + a simulated success is returned. When it IS configured, a real
// FCM message is sent to all of the consumer's active push subscriptions.
//
// Gated by NODE_ENV === "development" — returns 404 in production.
//
// Request:  { firebaseIdToken?: string, title?: string, body?: string }
//   - firebaseIdToken: also accepted in the body for convenience.
//   - title / body: optional — defaults to "Test from MindStack" / "If you
//     see this, ASSET consumer push is working ✓".
// Response: { sent: number, failed: number, noSubscription: number, results: [{ status, fcmMessageId?, error? }], devMode: boolean }
//
// Auth: Bearer <firebaseIdToken> in the Authorization header OR in the body.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getAssetConsumerFromRequest } from "@/lib/asset-consumer-auth"
import { sendConsumerPushNotification, isConsumerPushAvailable, getConsumerPushError } from "@/lib/consumer-push-service"

export const runtime = "nodejs"
export const maxDuration = 30

const bodySchema = z.object({
  firebaseIdToken: z.string().min(10).optional(),
  title: z.string().min(1).max(100).optional(),
  body: z.string().min(1).max(200).optional(),
  imageUrl: z.string().url().max(2048).optional(),
})

export async function POST(req: NextRequest) {
  // Dev-only gate.
  if (process.env.NODE_ENV !== "development") {
    return errorResponse("Test push endpoint is only available in development", 404)
  }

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

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  const title = parsed.data.title || "Test from MindStack"
  const bodyText = parsed.data.body || "If you see this, ASSET consumer push is working ✓"

  try {
    const result = await sendConsumerPushNotification(
      [ctx.consumer.id],
      {
        notification: {
          title,
          body: bodyText,
          image: parsed.data.imageUrl,
          click_action: "assetapp://test-push",
        },
        data: {
          test_push: "true",
          consumer_id: ctx.consumer.id,
          sent_at: new Date().toISOString(),
        },
        android: { channelId: "asset_test", priority: "high" },
        ios: { interruptionLevel: "active" },
      },
      { logLabel: "test-push" },
    )

    const devMode = !isConsumerPushAvailable()
    return json({
      ...result,
      devMode,
      ...(devMode ? { note: getConsumerPushError() || "FCM dev mode — payload logged, no real send." } : {}),
    })
  } catch (err: any) {
    console.error("[consumer/test-push] failed:", err?.message || err)
    return errorResponse("Test push failed: " + (err?.message || "unknown error"), 500)
  }
}
