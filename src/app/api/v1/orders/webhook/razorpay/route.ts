// Razorpay webhook handler
import { NextRequest, NextResponse } from "next/server"
import { processWebhookEvent } from "@/lib/payment-service"

export async function POST(req: NextRequest) {
  const body = await req.text() // raw body for signature verification
  const signature = req.headers.get("x-razorpay-signature") || ""
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || ""

  // Parse the event
  let event: any
  try { event = JSON.parse(body) } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }

  // Verify signature (skip in dev if no secret)
  if (webhookSecret) {
    const crypto = await import("crypto")
    const expectedSignature = crypto.createHmac("sha256", webhookSecret).update(body).digest("hex")
    if (signature !== expectedSignature) {
      console.error("[webhook] Invalid signature")
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 })
    }
  }

  // Process event (deduplicate via eventId)
  try {
    const result = await processWebhookEvent({
      webhookSource: "razorpay",
      eventId: event.event_id || event.id || `evt_${Date.now()}`,
      eventType: event.event || "unknown",
      payload: body,
      signature,
    })
    return NextResponse.json({ processed: result.processed })
  } catch (e: any) {
    // Always return 200 to prevent Razorpay retries (we already deduped)
    return NextResponse.json({ processed: false, error: e.message })
  }
}
