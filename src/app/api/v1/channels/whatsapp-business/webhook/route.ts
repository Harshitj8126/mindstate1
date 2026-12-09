import { NextRequest, NextResponse } from "next/server"
import { verifyBusinessWebhook, receiveWhatsAppBusinessMessage } from "@/lib/whatsapp-business-service"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/channels/whatsapp-business/webhook ──────────────────────────
// Meta webhook verification handshake. Meta sends GET with hub.mode=subscribe
// + hub.verify_token + hub.challenge. We return the challenge as plain text
// if the verify token matches. NOT auth-gated (Meta can't authenticate).
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode")
  const challenge = req.nextUrl.searchParams.get("hub.challenge")
  const verifyToken = req.nextUrl.searchParams.get("hub.verify_token")
  const challengeResponse = verifyBusinessWebhook(mode, challenge, verifyToken)
  if (challengeResponse === null) {
    return new NextResponse("Forbidden — verify token mismatch", { status: 403 })
  }
  return new NextResponse(challengeResponse, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  })
}

// ─── POST /api/v1/channels/whatsapp-business/webhook ─────────────────────────
// Meta inbound webhook for WhatsApp Business API. Always returns 200 to
// Meta (otherwise Meta retries). Handles:
//   - messages events (inbound DMs) → runs the RAG pipeline via
//     receiveWhatsAppBusinessMessage → the AI response is generated but
//     NOT pushed back to WhatsApp in this handler (the existing
//     safe-send-service.ts safeSend is the outbound path; a future
//     enhancement would push the AI reply immediately here).
//   - message_status events (sent/delivered/read) → logged to ChannelEvent.
//   - Other events → ignored (still 200).
export async function POST(req: NextRequest) {
  let parsed: any
  try {
    parsed = await req.json()
  } catch {
    return NextResponse.json({ status: "invalid_json", processed: false }, { status: 200 })
  }

  // Meta's webhook envelope: entry[0].changes[0].value
  const entry = parsed?.entry?.[0]
  const changes = entry?.changes?.[0]
  if (!changes) {
    return NextResponse.json({ status: "ignored", processed: false, reason: "no_changes" }, { status: 200 })
  }

  const value = changes.value
  const field = changes.field

  // ─── Inbound message ──────────────────────────────────────────────────
  if (field === "messages" && value?.messages?.length > 0) {
    const msg = value.messages[0]
    const wabaPhoneNumberId = value.metadata?.phone_number_id
    const from = msg.from
    const messageText = msg.text?.body || ""
    const messageId = msg.id
    const timestamp = msg.timestamp

    if (!wabaPhoneNumberId || !from || !messageText) {
      return NextResponse.json({ status: "ignored", processed: false, reason: "missing_fields" }, { status: 200 })
    }

    try {
      const result = await receiveWhatsAppBusinessMessage({
        wabaPhoneNumberId,
        from,
        messageText,
        messageId,
        timestamp,
      })
      // The AI response is generated inside receiveChannelMessage. To push it
      // back to WhatsApp, we'd call sendBusinessMessage here with result.response.
      // For now, we log it — the existing inbox tab shows the conversation.
      // (A future enhancement will push the reply immediately.)
      return NextResponse.json({
        status: "ok",
        processed: true,
        conversationId: result.conversationId,
        channelId: result.channelId,
        tenantId: result.tenantId,
        escalated: result.escalated,
        // Note: the AI response is NOT pushed back to WhatsApp in this handler.
        // The outbound send path is safeSend (the Phase 7 shared layer) — a
        // future enhancement would call sendBusinessMessage(tenantId, channelId,
        // from, result.response) here to auto-reply.
      }, { status: 200 })
    } catch (e: any) {
      return NextResponse.json({
        status: "error",
        processed: false,
        error: e?.message || String(e),
      }, { status: 200 })
    }
  }

  // ─── Message status (sent/delivered/read) ─────────────────────────────
  if (field === "messages" && value?.statuses?.length > 0) {
    for (const status of value.statuses) {
      const wabaPhoneNumberId = value.metadata?.phone_number_id
      const channel = await db.connectedChannel.findFirst({
        where: { type: "whatsapp_business", accountId: wabaPhoneNumberId },
        select: { id: true, tenantId: true },
      })
      if (channel) {
        await db.channelEvent.create({
          data: {
            tenantId: channel.tenantId,
            connectedChannelId: channel.id,
            channelType: "whatsapp_business",
            eventType: `status_${status.status}`,
            eventData: JSON.stringify({
              messageId: status.id,
              status: status.status,
              timestamp: status.timestamp,
              recipient: status.recipient_id,
            }),
          },
        }).catch(() => {})
      }
    }
    return NextResponse.json({ status: "ok", processed: true, event: "status_update" }, { status: 200 })
  }

  // ─── Other events (ignored) ───────────────────────────────────────────
  return NextResponse.json({ status: "ignored", processed: false, field }, { status: 200 })
}
