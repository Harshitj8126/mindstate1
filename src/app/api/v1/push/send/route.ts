import { NextRequest, NextResponse } from "next/server"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { sendPushNotification, logNotification } from "@/lib/push-service"
import { z } from "zod"

// ─── POST /api/v1/push/send ─────────────────────────────────────────────────
// Internal route (auth required) that sends a push notification to all
// subscribers for the tenant. Used by the webhook handler + event emitter.

const sendSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(500),
  image: z.string().optional(),
  tag: z.string().optional(),
  url: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = sendSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const { title, body: notifBody, image, tag, url } = parsed.data

  // Send the push notification
  const result = await sendPushNotification(ctx.tenant.id, {
    title,
    body: notifBody,
    image,
    tag,
    url: url || "/dashboard",
    icon: "/icon-192.png",
  })

  // Also log it for the notification center
  await logNotification(ctx.tenant.id, tag || "info", title, notifBody, image, url)

  return NextResponse.json({ success: result.success, sent: result.sent, failed: result.failed })
}
