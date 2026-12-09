import { NextRequest, NextResponse } from "next/server"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { subscribeToPush } from "@/lib/push-service"

// ─── POST /api/v1/push/subscribe ────────────────────────────────────────────
// Receives the browser's PushSubscription JSON + saves to DB.
// Called from the frontend after the user grants notification permission.

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const body = await req.json()
    const { endpoint, keys } = body

    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return errorResponse("Invalid PushSubscription: missing endpoint or keys", 422)
    }

    const result = await subscribeToPush(ctx.tenant.id, ctx.user.id, { endpoint, keys })

    if (!result.success) {
      return errorResponse(result.error || "Failed to subscribe", 500)
    }

    return NextResponse.json({ success: true, subscriptionId: result.subscriptionId })
  } catch (err: any) {
    console.error("[push/subscribe] Error:", err)
    return errorResponse(err?.message || "Failed to subscribe", 500)
  }
}
