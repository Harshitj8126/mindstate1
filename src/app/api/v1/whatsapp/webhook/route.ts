import { NextRequest, NextResponse } from "next/server"
import { verifyWebhook, receiveMessage, getMetaConfig } from "@/lib/whatsapp-service"
import crypto from "crypto"

// ─── GET /api/v1/whatsapp/webhook ─────────────────────────────────────────
// Meta webhook verification handshake. When you subscribe in the Meta WhatsApp
// Manager, Meta GETs the webhook URL with:
//   ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
// If the verify_token matches META_VERIFY_TOKEN, echo the challenge back as
// plain text. NO auth — Meta can't authenticate.
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode")
  const challenge = req.nextUrl.searchParams.get("hub.challenge")
  const token = req.nextUrl.searchParams.get("hub.verify_token")

  const challengeResponse = verifyWebhook(mode, challenge, token)
  if (challengeResponse === null) {
    return new NextResponse("Forbidden — verify token mismatch", { status: 403 })
  }
  // Meta requires the challenge echoed back as plain text, not JSON.
  return new NextResponse(challengeResponse, {
    status: 200,
    headers: { "Content-Type": "text/plain" },
  })
}

// ─── POST /api/v1/whatsapp/webhook ────────────────────────────────────────
// Inbound WhatsApp message handler. NO auth (Meta can't authenticate). Flow:
//   1. Parse the raw body
//   2. Call receiveMessage() which:
//        - finds the tenant by phone_number_id
//        - finds the active chatbot
//        - dispatches on the inbound message type (text, image, audio,
//          document, video, location, button, interactive) and extracts a
//          user-text payload to feed into the RAG pipeline
//          (image → VLM OCR; audio → ASR; document → extractText; location →
//          stored; button / interactive → button ID)
//        - persists Conversation + Message (channel=whatsapp)
//        - runs ragQuery() in rich-response mode so the LLM can emit carousels,
//          product cards, buttons, lists, offers
//        - sends the response back via sendRichResponse (multi-message: text
//          → rich blocks → suggestions) or sendMessage (plain-text fallback)
//   3. Return 200 OK (Meta retries if non-200 within ~25s). Unsupported
//      inbound types (sticker / reaction / contacts) still return 200 with
//      a friendly reply so the customer isn't left hanging.
export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const signature = req.headers.get("x-hub-signature-256") || ""

  // ─── Webhook signature verification ────────────────────────────────────
  // In production with META_APP_SECRET: verify HMAC-SHA256. In dev: skip.
  const appSecret = process.env.META_APP_SECRET || ""
  if (appSecret && process.env.NODE_ENV === "production") {
    const expectedSig = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex")
    if (signature !== expectedSig) {
      console.error("[whatsapp/webhook] Invalid X-Hub-Signature-256 — rejecting")
      return NextResponse.json({ status: "forbidden", error: "Invalid webhook signature" }, { status: 403 })
    }
  }

  let parsed: any
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    // Always return 200 to Meta (even on parse errors) — otherwise Meta will
    // hammer the endpoint with retries. Surface the error in the body so logs
    // can pick it up. Meta's contract requires 200 within ~25s.
    return NextResponse.json(
      { status: "invalid_json", processed: false, error: "Request body is not valid JSON" },
      { status: 200 },
    )
  }

  const result = await receiveMessage(parsed)

  // Always return 200 to Meta (even on internal errors) — otherwise Meta will
  // hammer the endpoint with retries. Surface the error in the body for logs.
  if (result.processed) {
    return NextResponse.json({
      status: "ok",
      processed: true,
      tenantId: result.tenantId,
      chatbotId: result.chatbotId,
      conversationId: result.conversationId,
      customerPhone: result.customerPhone,
      responseSent: result.responseSent,
      dev: result.dev,
    }, { status: 200 })
  }

  // Not processed (status update, unsupported type, no tenant) — still 200.
  return NextResponse.json({
    status: "ignored",
    processed: false,
    error: result.error,
  }, { status: 200 })
}

// ─── Self-describe (not part of Meta's protocol, but handy for the dashboard)
export async function PUT() {
  const cfg = getMetaConfig()
  return NextResponse.json({
    service: "whatsapp-cloud-api-webhook",
    dev: cfg.devMode,
    apiVersion: cfg.apiVersion,
    phoneNumberIdConfigured: !!cfg.phoneNumberId,
    tokenConfigured: !!cfg.token,
    verifyTokenConfigured: !!cfg.verifyToken,
    endpoints: {
      GET: "Meta webhook verification handshake",
      POST: "Meta inbound message (text/image/audio/document/video/location/button/interactive) → multimodal RAG → WhatsApp reply",
    },
    inboundTypesSupported: [
      "text",
      "image (VLM OCR)",
      "document (extractText)",
      "audio (ASR)",
      "video (helpful text reply)",
      "location (stored + thank-you)",
      "button (button ID as query)",
      "interactive.button_reply",
      "interactive.list_reply",
    ],
  })
}
