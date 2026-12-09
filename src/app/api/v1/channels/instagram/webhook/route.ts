import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyInstagramWebhook, receiveInstagramDM } from "@/lib/instagram-service"

// ─── Instagram webhook — NOT auth-gated (Meta sends webhooks) ────────────────
// Same pattern as the existing WhatsApp webhook route:
//   - GET  = Meta webhook verification handshake (?hub.mode=subscribe&...)
//   - POST = Meta inbound event (DMs, message_seen, etc.)

export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode")
  const challenge = req.nextUrl.searchParams.get("hub.challenge")
  const token = req.nextUrl.searchParams.get("hub.verify_token")
  const challengeResponse = verifyInstagramWebhook(mode, challenge, token)
  if (challengeResponse === null) {
    return new NextResponse("Forbidden — verify token mismatch", { status: 403 })
  }
  return new NextResponse(challengeResponse, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  })
}

// ─── POST /api/v1/channels/instagram/webhook ───────────────────────────────
// Meta inbound IG DM handler. Always returns 200 to Meta (otherwise Meta
// retries). For each DM event we:
//   1. Look up the ConnectedChannel row by IG account ID + tenant (from
//      the webhook recipient ID)
//   2. Resolve the tenant from the channel
//   3. Call receiveInstagramDM which creates a Conversation with
//      channel="instagram" + connectedChannelId set, runs the RAG pipeline,
//      and returns the AI response
//   4. (Phase 2) Push the AI response back to IG via the send API. For
//      Phase 1 we just log it.
export async function POST(req: NextRequest) {
  let parsed: any
  try {
    parsed = await req.json()
  } catch {
    return NextResponse.json(
      { status: "invalid_json", processed: false },
      { status: 200 },
    )
  }

  const entry = parsed?.entry?.[0]
  const messaging = entry?.messaging?.[0]
  if (!messaging) {
    // Could be a status event (sent/delivered/read) — ignore for Phase 1
    return NextResponse.json({ status: "ignored", processed: false, reason: "no_messaging_event" }, { status: 200 })
  }

  const senderId = String(messaging.sender?.id || "")
  const recipientId = String(messaging.recipient?.id || "") // IG account ID
  const messageText = String(messaging.message?.text || "")
  const messageId = String(messaging.message?.mid || "")

  if (!senderId || !recipientId || !messageText) {
    return NextResponse.json({ status: "ignored", processed: false, reason: "missing_fields" }, { status: 200 })
  }

  // Find the ConnectedChannel by IG account ID
  const channel = await db.connectedChannel.findFirst({
    where: { type: "instagram", accountId: recipientId, status: "connected" },
  })
  if (!channel) {
    return NextResponse.json(
      { status: "ignored", processed: false, reason: "no_channel_for_recipient" },
      { status: 200 },
    )
  }

  try {
    const result = await receiveInstagramDM({
      tenantId: channel.tenantId,
      channelId: channel.id,
      senderId,
      messageText,
      messageId,
    })
    return NextResponse.json(
      {
        status: "ok",
        processed: true,
        tenantId: channel.tenantId,
        channelId: channel.id,
        conversationId: result.conversationId,
        dev: result.dev,
      },
      { status: 200 },
    )
  } catch (e: any) {
    return NextResponse.json(
      { status: "error", processed: false, error: e?.message || String(e) },
      { status: 200 },
    )
  }
}
