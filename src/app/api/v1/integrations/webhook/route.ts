import { NextRequest, NextResponse } from "next/server"

export const runtime = "nodejs"
export const maxDuration = 15

// Scaffold: POST /api/v1/integrations/webhook
// Phase 2 will route inbound webhooks from Tally/Zoho to their adapters.
// For Phase 1 this just accepts the webhook + returns 200 (always 200 so the
// source system doesn't retry).
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  // Phase 2: route by source header or payload shape to the right adapter's
  // webhook handler. For now, just log + return 200.
  return NextResponse.json({
    status: "scaffold",
    message: "Webhook received. Handler logic comes in Phase 2.",
  })
}

export async function GET() {
  return NextResponse.json({
    status: "scaffold",
    message: "Webhook receiver is mounted. Configure this URL in your provider's webhook settings.",
  })
}
