import { NextRequest, NextResponse } from "next/server"
import { handlePorterWebhook } from "@/lib/delivery-tracker"
import { verifyWebhookSignature } from "@/lib/porter-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/delivery/webhook
// Receives status updates from Porter Enterprise API.
// Porter signs each webhook with HMAC-SHA256 in the X-Porter-Signature header.
// In dev (no PORTER_WEBHOOK_SECRET), the signature is not verified.
export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const signature = req.headers.get("x-porter-signature") || ""

  // Verify signature if configured
  if (process.env.PORTER_WEBHOOK_SECRET) {
    if (!verifyWebhookSignature(rawBody, signature)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 })
    }
  }

  let payload: any
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  try {
    const delivery = await handlePorterWebhook(payload)
    if (!delivery) {
      // Could be a webhook for an order we don't track — acknowledge so Porter doesn't retry
      return NextResponse.json({ ok: true, matched: false })
    }
    return NextResponse.json({ ok: true, matched: true, deliveryId: delivery.id })
  } catch (err: any) {
    console.error("[delivery/webhook] failed:", err?.message)
    return NextResponse.json({ error: "Internal error" }, { status: 500 })
  }
}
