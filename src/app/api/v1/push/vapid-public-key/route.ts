import { NextRequest, NextResponse } from "next/server"
import { getVapidPublicKey, isPushEnabled } from "@/lib/push-service"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/push/vapid-public-key ───────────────────────────────────────
// Returns the VAPID public key for the frontend to use in PushManager.subscribe.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  return NextResponse.json({
    publicKey: getVapidPublicKey(),
    enabled: isPushEnabled(),
  })
}
