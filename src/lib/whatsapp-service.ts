// ─── WhatsApp Cloud API service (Meta Graph API v20.0) ──────────────────────
// Wraps the Meta WhatsApp Cloud API with helpers for sending text + template
// messages, verifying the webhook handshake, and processing inbound messages.
// The receiveMessage helper routes inbound WhatsApp messages into the RAG
// chatbot so businesses can answer customer questions straight from WhatsApp.
//
// Environment variables (with dev fallback so the webhook route still loads):
//   - WHATSAPP_TOKEN / META_WHATSAPP_TOKEN  (system-user access token)
//   - META_PHONE_NUMBER_ID                   (the WhatsApp Business number ID)
//   - META_VERIFY_TOKEN                       (the verify token you set in Meta)
//   - WHATSAPP_API_VERSION / META_API_VERSION (default: v20.0 — required for carousel)
//
// In dev mode (no env vars), sendMessage / sendTemplateMessage / all multimodal
// send methods are no-ops that log + return success. receiveMessage still runs
// the RAG pipeline so the chatbot works end-to-end — the response is returned
// in the webhook HTTP body instead of being pushed back to WhatsApp.
//
// Phase 3 (multimodal): adds builders for image / document / audio / button /
// list / carousel / location-request / single-product messages, a RichResponse
// → WhatsAppOutbound[] channel adapter, media upload + download helpers, and
// inbound handlers for image / audio / document / video / location / button /
// list_reply / button_reply. See docs/RESEARCH-CHATBOT-ARCHITECTURE.md §5 + §7.

import { db } from "./db"
import { ragQuery } from "./ai"
import { logEvent, getPlanConfig } from "./api-helpers"
import { sha256 } from "./auth"
import { handleCustomerMessage } from "./r1-receptionist/conversation-manager"
import {
  buildTextMessage,
  buildImageMessage,
  buildDocumentMessage,
  buildAudioMessage,
  buildButtonMessage,
  buildListMessage,
  buildCarouselMessage,
  type WhatsAppOutbound,
  type WhatsAppCarouselCard,
} from "./whatsapp-multimodal"

// Re-export the WhatsAppCarouselCard INPUT type so dashboard routes and other
// callers can `import { WhatsAppCarouselCard } from "@/lib/whatsapp-service"`.
export type { WhatsAppCarouselCard, WhatsAppOutbound } from "./whatsapp-multimodal"
import { richResponseToWhatsApp, type WhatsAppAdapterConfig } from "./whatsapp-channel-adapter"
import { downloadMedia } from "./whatsapp-media"
import { extractText } from "./document-extraction"
import { ocrImage } from "./ocr-service"
import type { RichResponse } from "./rich-response"
import ZAI from "z-ai-web-dev-sdk"

const META_WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN || process.env.META_WHATSAPP_TOKEN || ""
const META_PHONE_NUMBER_ID = process.env.META_PHONE_NUMBER_ID || ""
const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || "ms_whatsapp_verify_dev"
const META_API_VERSION = process.env.WHATSAPP_API_VERSION || process.env.META_API_VERSION || "v20.0"

// ─── R1 Receptionist — Phase 1B: feature flag for owner-response routing ────
// When true, inbound WhatsApp messages from the tenant's whatsappNumber are
// checked against open AiEscalationLog rows + routed back to the customer via
// routeOwnerResponse. Disable (set to false) if the owner uses the business
// number to also message the bot (the owner's messages would be intercepted
// as escalation responses). Phase 5 will add a separate Tenant.ownerPhone
// field so the owner can use a different number.
const R1_OWNER_RESPONSE_ROUTES_OPEN_ESCALATIONS = true

// Delay between sequential WhatsApp sends (ms). WhatsApp Cloud API rate limits
// at 80 messages/second per phone number — 100ms keeps us well under that while
// avoiding out-of-order delivery.
const SEND_INTER_MESSAGE_DELAY_MS = 100

export const WHATSAPP_DEV_MODE =
  !META_WHATSAPP_TOKEN || !META_PHONE_NUMBER_ID

interface MetaConfig {
  token: string
  phoneNumberId: string
  verifyToken: string
  apiVersion: string
  devMode: boolean
}
export function getMetaConfig(): MetaConfig {
  return {
    token: META_WHATSAPP_TOKEN,
    phoneNumberId: META_PHONE_NUMBER_ID,
    verifyToken: META_VERIFY_TOKEN,
    apiVersion: META_API_VERSION,
    devMode: WHATSAPP_DEV_MODE,
  }
}

// ─── Webhook verification handshake ──────────────────────────────────────────
// Meta GETs the webhook URL with `?hub.mode=subscribe&hub.verify_token=...&hub.
// challenge=...`. If the verify_token matches, we MUST echo the challenge back
// as plain text (200). Anything else → 403.
export function verifyWebhook(
  mode: string | null,
  challenge: string | null,
  token: string | null,
): string | null {
  if (mode !== "subscribe") return null
  if (token !== META_VERIFY_TOKEN) return null
  if (!challenge) return null
  return challenge
}

// ─── Send a text message ─────────────────────────────────────────────────────
export interface SendMessageResult {
  success: boolean
  messageId?: string
  recipient?: string
  dev?: boolean
  error?: string
}

export async function sendMessage(
  phoneNumber: string,
  message: string,
  chatbotId?: string,
): Promise<SendMessageResult> {
  // Normalize: strip non-digits, keep leading country code
  const recipient = phoneNumber.replace(/[^\d]/g, "")
  if (!recipient) {
    return { success: false, error: "Invalid phone number" }
  }

  if (WHATSAPP_DEV_MODE) {
    console.log(`[whatsapp][dev] Would send to ${recipient}: ${message.slice(0, 100)}${message.length > 100 ? "…" : ""}`)
    return {
      success: true,
      dev: true,
      messageId: `dev_msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipient,
    }
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${META_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${META_WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type: "text",
          text: { body: message, preview_url: false },
        }),
      },
    )
    const data = await res.json()
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Meta API ${res.status}`, recipient }
    }
    const messageId = data?.messages?.[0]?.id
    if (chatbotId) {
      logEvent({
        tenantId: await findTenantIdByPhoneNumberId(META_PHONE_NUMBER_ID) || "",
        chatbotId,
        eventType: "whatsapp_message_sent",
        properties: { recipient, messageId, direction: "outbound" },
      }).catch(() => {})
    }
    return { success: true, messageId, recipient }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e), recipient }
  }
}

// ─── Send a template message ────────────────────────────────────────────────
// Templates must be pre-approved in the Meta WhatsApp Manager. `params` is the
// list of values to substitute into the template's body components, in order.
export type TemplateMessageResult = SendMessageResult

// ─── Extended template send: supports rich components (header/footer/buttons) ──
//
// The new `sendRichTemplateMessage` accepts a pre-built template payload
// (from whatsapp-templates.ts buildTemplatePayload) with:
//   - Header: image, video, or document
//   - Body: text parameters
//   - Footer: text
//   - Buttons: quick_reply, URL, phone_number with parameters
//
// The original sendTemplateMessage is kept for backwards compatibility
// (body-only text params).

export async function sendRichTemplateMessage(
  phoneNumber: string,
  templatePayload: any,
): Promise<TemplateMessageResult> {
  const recipient = phoneNumber.replace(/[^\d]/g, "")
  if (!recipient) return { success: false, error: "Invalid phone number" }

  if (WHATSAPP_DEV_MODE) {
    console.log(`[whatsapp][dev] Rich template to ${recipient}:`, JSON.stringify(templatePayload, null, 2))
    return {
      success: true,
      dev: true,
      messageId: `dev_rtpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipient,
    }
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${META_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${META_WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type: "template",
          template: templatePayload,
        }),
      },
    )
    const data = await res.json()
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Meta API ${res.status}`, recipient }
    }
    return { success: true, messageId: data?.messages?.[0]?.id, recipient }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e), recipient }
  }
}

export async function sendTemplateMessage(
  phoneNumber: string,
  templateName: string,
  params: string[] = [],
  languageCode = "en_US",
): Promise<TemplateMessageResult> {
  const recipient = phoneNumber.replace(/[^\d]/g, "")
  if (!recipient) return { success: false, error: "Invalid phone number" }

  if (WHATSAPP_DEV_MODE) {
    console.log(`[whatsapp][dev] Template '${templateName}' to ${recipient}: ${JSON.stringify(params)}`)
    return {
      success: true,
      dev: true,
      messageId: `dev_tpl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipient,
    }
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${META_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${META_WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: recipient,
          type: "template",
          template: {
            name: templateName,
            language: { code: languageCode },
            components: [
              {
                type: "body",
                parameters: params.map((p) => ({ type: "text", text: String(p) })),
              },
            ],
          },
        }),
      },
    )
    const data = await res.json()
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Meta API ${res.status}`, recipient }
    }
    return { success: true, messageId: data?.messages?.[0]?.id, recipient }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e), recipient }
  }
}

// ─── Multimodal send methods (Phase 3) ───────────────────────────────────────
// All multimodal sends flow through `sendWhatsAppOutbound()` — the generic
// Meta Graph API POST. The typed wrappers below build the WhatsAppOutbound
// payload via whatsapp-multimodal.ts and hand off to that generic sender.
//
// Dev mode behaviour: if WHATSAPP_DEV_MODE is true, the message is logged and
// a mock success response is returned (no actual HTTP call). This keeps the
// webhook + dashboard paths unit-testable without a real Meta connection.

// Normalize phone numbers to E.164-ish digits-only form.
function normalizePhone(phone: string): string {
  return (phone || "").replace(/[^\d]/g, "")
}

// Sleep helper for sequential send pacing.
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Look up the tenant for a given phone_number_id (used for analytics logging).
// Exported here so the adapter / media modules can use it via the same lookup
// the webhook uses.
export async function resolveTenantIdByPhoneNumberId(
  phoneNumberId: string
): Promise<string | null> {
  return findTenantIdByPhoneNumberId(phoneNumberId)
}

// ─── Generic: send any WhatsAppOutbound payload ─────────────────────────────
export async function sendWhatsAppOutbound(
  payload: WhatsAppOutbound,
  chatbotId?: string,
): Promise<SendMessageResult> {
  const recipient = normalizePhone(payload.to)
  if (!recipient) {
    return { success: false, error: "Invalid phone number" }
  }
  // Force the recipient to the normalized form
  const finalPayload: WhatsAppOutbound = { ...payload, to: recipient }

  if (WHATSAPP_DEV_MODE) {
    const preview =
      finalPayload.type === "text"
        ? finalPayload.text?.body?.slice(0, 100) || ""
        : finalPayload.type === "image"
        ? `[image ${finalPayload.image?.link?.slice(0, 60)}]`
        : finalPayload.type === "document"
        ? `[doc ${finalPayload.document?.filename}]`
        : finalPayload.type === "audio"
        ? `[audio ${finalPayload.audio?.link?.slice(0, 60)}]`
        : finalPayload.type === "interactive"
        ? `[interactive ${finalPayload.interactive?.type}]`
        : `[${finalPayload.type}]`
    console.log(`[whatsapp][dev] Would send to ${recipient}: ${preview}${preview.length >= 100 ? "…" : ""}`)
    return {
      success: true,
      dev: true,
      messageId: `dev_msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      recipient,
    }
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${META_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${META_WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(finalPayload),
      },
    )
    const data = await res.json()
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Meta API ${res.status}`, recipient }
    }
    const messageId = data?.messages?.[0]?.id
    if (chatbotId) {
      logEvent({
        tenantId: await findTenantIdByPhoneNumberId(META_PHONE_NUMBER_ID) || "",
        chatbotId,
        eventType: "whatsapp_message_sent",
        properties: { recipient, messageId, direction: "outbound", type: finalPayload.type },
      }).catch(() => {})
    }
    return { success: true, messageId, recipient }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e), recipient }
  }
}

// ─── Image message ────────────────────────────────────────────────────────────
export async function sendImage(
  phoneNumber: string,
  imageUrl: string,
  caption?: string,
  chatbotId?: string,
): Promise<SendMessageResult> {
  return sendWhatsAppOutbound(
    buildImageMessage(normalizePhone(phoneNumber), imageUrl, caption),
    chatbotId,
  )
}

// ─── Document message ────────────────────────────────────────────────────────
export async function sendDocument(
  phoneNumber: string,
  documentUrl: string,
  filename: string,
  caption?: string,
  chatbotId?: string,
): Promise<SendMessageResult> {
  return sendWhatsAppOutbound(
    buildDocumentMessage(normalizePhone(phoneNumber), documentUrl, filename, caption),
    chatbotId,
  )
}

// ─── Audio message (voice reply) ─────────────────────────────────────────────
export async function sendAudio(
  phoneNumber: string,
  audioUrl: string,
  chatbotId?: string,
): Promise<SendMessageResult> {
  return sendWhatsAppOutbound(
    buildAudioMessage(normalizePhone(phoneNumber), audioUrl),
    chatbotId,
  )
}

// ─── Interactive: button message ──────────────────────────────────────────────
export async function sendButtons(
  phoneNumber: string,
  body: string,
  buttons: { id: string; title: string }[],
  header?: string,
  footer?: string,
  chatbotId?: string,
): Promise<SendMessageResult> {
  return sendWhatsAppOutbound(
    buildButtonMessage(normalizePhone(phoneNumber), body, buttons, header, footer),
    chatbotId,
  )
}

// ─── Interactive: list message ───────────────────────────────────────────────
export async function sendList(
  phoneNumber: string,
  body: string,
  buttonText: string,
  title: string,
  sections: { title: string; rows: { id: string; title: string; description?: string }[] }[],
  chatbotId?: string,
): Promise<SendMessageResult> {
  return sendWhatsAppOutbound(
    buildListMessage(normalizePhone(phoneNumber), body, buttonText, title, sections),
    chatbotId,
  )
}

// ─── Interactive: carousel (v20+) ────────────────────────────────────────────
export async function sendCarousel(
  phoneNumber: string,
  body: string,
  cards: WhatsAppCarouselCard[],
  chatbotId?: string,
): Promise<SendMessageResult> {
  return sendWhatsAppOutbound(
    buildCarouselMessage(normalizePhone(phoneNumber), body, cards),
    chatbotId,
  )
}

// ─── Send a RichResponse as a sequence of WhatsApp messages ──────────────────
// This is the main integration point between the LLM's structured output and
// the WhatsApp channel. It:
//   1. Calls richResponseToWhatsApp() to convert the RichResponse into an
//      ordered list of WhatsAppOutbound payloads (text first, then rich blocks,
//      then suggestions + CTA).
//   2. Sends each message sequentially with a small delay (100ms) to stay
//      within WhatsApp's per-number rate limit and preserve ordering.
//   3. Returns the result of the LAST message sent (so callers can detect
//      end-of-batch failures). Per-message results are logged for debugging.
export interface SendRichResponseResult extends SendMessageResult {
  sentCount: number
  failedCount: number
}

export async function sendRichResponse(
  phoneNumber: string,
  response: RichResponse,
  tenantId: string,
  chatbotId?: string,
  config?: WhatsAppAdapterConfig,
): Promise<SendRichResponseResult> {
  const messages = await richResponseToWhatsApp(
    response,
    normalizePhone(phoneNumber),
    tenantId,
    config,
  )

  let sentCount = 0
  let failedCount = 0
  let lastResult: SendMessageResult = { success: false, error: "no messages sent" }

  for (let i = 0; i < messages.length; i++) {
    if (i > 0) {
      await sleep(SEND_INTER_MESSAGE_DELAY_MS)
    }
    const r = await sendWhatsAppOutbound(messages[i], chatbotId)
    if (r.success) sentCount++
    else failedCount++
    lastResult = r
    if (!r.success) {
      console.error(`[whatsapp] sendRichResponse: message ${i + 1}/${messages.length} failed: ${r.error}`)
    }
  }

  return {
    ...lastResult,
    sentCount,
    failedCount,
  }
}

// ─── Look up tenant from incoming webhook (by phone_number_id) ──────────────
async function findTenantIdByPhoneNumberId(phoneNumberId: string): Promise<string | null> {
  if (!phoneNumberId) return null
  // The Tenant schema stores `whatsappNumber` (the display phone number like
  // "+919876543210"), not the internal phone_number_id. In a multi-tenant prod
  // setup we'd extend the schema to store the Meta phone_number_id per tenant.
  // For now: scan tenants and match against a JSON-encoded phone_number_id
  // stored on the tenant's PosConnection.config (the WhatsApp Business Number
  // is typically associated with the tenant's primary chatbot). If no match,
  // fall back to the first tenant so the webhook still works in single-tenant
  // dev setups.
  const tenants = await db.tenant.findMany({
    select: {
      id: true,
      name: true,
      whatsappNumber: true,
      status: true,
      planTier: true,
      businessType: true,
      posConnections: { select: { config: true }, take: 1 },
    },
  })
  for (const t of tenants) {
    const cfg = t.posConnections[0]?.config
    if (cfg) {
      try {
        const parsed = JSON.parse(cfg)
        if (parsed?.whatsappPhoneNumberId === phoneNumberId) return t.id
      } catch {}
    }
  }
  // Fall back to first active tenant (single-tenant dev)
  const active = tenants.find((t) => t.status === "active") || tenants[0]
  return active?.id || null
}

// ─── Status callback: advance a BroadcastRecipient's status ────────────────
// Meta fires "sent" first, then "delivered", then "read". Status values are
// monotonic — we never go backwards (read → delivered would be a bug on Meta's
// side). This helper:
//   1. Finds BroadcastRecipient rows matching the phone + tenant (could be
//      multiple across different broadcasts — Meta sends a status per message
//      ID, but we only have the recipient phone, so we match the most recent
//      sent/pending recipient for that phone within the tenant).
//   2. Skips rows already at the same or "later" status (idempotent).
//   3. Updates the recipient row + re-computes the parent Broadcast's
//      deliveredCount + readCount aggregates from BroadcastRecipient rows.
//
// Returns 1 if the recipient was updated, 0 if it was skipped (already in the
// target status or no matching recipient).
const STATUS_RANK: Record<string, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  failed: -1,
}

export async function advanceRecipientStatus(
  tenantId: string | null,
  phone: string,
  status: string,
): Promise<number> {
  if (!phone || !status) return 0
  const normalized = status.toLowerCase()
  if (STATUS_RANK[normalized] === undefined) return 0 // unknown status

  // Find BroadcastRecipient rows for this phone within this tenant.
  // tenantId may be null if the webhook can't resolve it — then we fall back to
  // matching by phone only (single-tenant dev).
  const where: any = { phone }
  if (tenantId) {
    where.broadcast = { tenantId }
  }
  const candidates = await db.broadcastRecipient.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 20, // cap so we don't accidentally update ancient broadcasts
    include: { broadcast: { select: { id: true } } },
  })
  if (candidates.length === 0) return 0

  const targetRank = STATUS_RANK[normalized]
  const affectedBroadcastIds = new Set<string>()
  let updated = 0

  for (const r of candidates) {
    // Only advance recipients that are currently "sent" or earlier (so the
    // status sequence stays monotonic). Don't touch "failed" recipients.
    const currentRank = STATUS_RANK[r.status] ?? 0
    if (currentRank < 0) continue // failed — leave alone
    if (targetRank <= currentRank) continue // already at or past this status
    if (r.status === "pending") continue // never actually sent — skip

    await db.broadcastRecipient.update({
      where: { id: r.id },
      data: { status: normalized },
    })
    affectedBroadcastIds.add(r.broadcast.id)
    updated++
  }

  // Recompute aggregate counts on each affected Broadcast
  for (const broadcastId of affectedBroadcastIds) {
    try {
      const agg = await db.broadcastRecipient.groupBy({
        by: ["status"],
        where: { broadcastId },
        _count: true,
      })
      const deliveredCount = agg.find((a) => a.status === "delivered")?._count || 0
      const readCount = agg.find((a) => a.status === "read")?._count || 0
      const sentCount = agg.find((a) => a.status === "sent")?._count || 0
      const failedCount = agg.find((a) => a.status === "failed")?._count || 0
      await db.broadcast.update({
        where: { id: broadcastId },
        data: { deliveredCount, readCount, sentCount, failedCount },
      })
    } catch (e) {
      console.error("[whatsapp] aggregate broadcast update failed:", e)
    }
  }

  return updated ? 1 : 0
}

// ─── Process an inbound webhook payload ──────────────────────────────────────
// Meta POSTs the webhook with `entry[].changes[].value.messages[]`. Each
// message has `from` (customer phone), `type` ("text" | "image" | "audio" |
// "document" | "video" | "location" | "button" | "interactive"), and a payload
// specific to the type. This helper:
//   1. Extracts the customer phone (with contacts[0].wa_id fallback)
//   2. Finds the tenant (by phone_number_id) + their primary chatbot
//   3. Dispatches on message type — for media types, downloads the media and
//      runs the appropriate extraction pipeline (VLM OCR for images, ASR for
//      audio, document text extraction for documents). The extracted text +
//      any caption become the user "message" fed into RAG.
//   4. Persists a `Conversation` + `Message` (channel: whatsapp)
//   5. Runs `ragQuery()` in rich-response mode so the LLM can emit carousels,
//      product cards, buttons, lists, offers when appropriate
//   6. Sends the response back via `sendRichResponse()` (multi-message: text
//      → rich blocks → suggestions) or `sendMessage()` (plain-text fallback)
//
// Status callbacks: Meta POSTs `entry[].changes[].value.statuses[]` with
//   { id, recipient, status: "sent"|"delivered"|"read", timestamp } for each
//   outbound message state change. We update the matching BroadcastRecipient
//   status (sent → delivered → read) and the parent Broadcast aggregate counts
//   so the dashboard reflects real delivery + read metrics.
export interface ReceiveMessageResult {
  processed: boolean
  tenantId?: string
  chatbotId?: string
  conversationId?: string
  customerPhone?: string
  userMessage?: string
  responseMessage?: string
  responseSent?: boolean
  statusUpdates?: number
  dev?: boolean
  error?: string
  // ─── Phase 5 — AI agent lifecycle metadata ─────────────────────────────
  // Set when the AI agent decided NOT to respond (acknowledgment, paused).
  // The webhook still returns 200, but no WhatsApp reply was sent.
  aiAgentSkipped?: boolean
  aiAgentReason?: string
}

export async function receiveMessage(
  webhookData: any,
): Promise<ReceiveMessageResult> {
  try {
    const entry = webhookData?.entry?.[0]
    const change = entry?.changes?.[0]
    const value = change?.value
    const phoneNumberId = value?.metadata?.phone_number_id
    const message = value?.messages?.[0]
    const statuses = value?.statuses

    // ─── Status callback path (sent / delivered / read) ───────────────────────
    if (!message && Array.isArray(statuses) && statuses.length > 0) {
      const tenantId = await findTenantIdByPhoneNumberId(phoneNumberId)
      let updated = 0
      for (const s of statuses) {
        try {
          const phone = String(s.recipient || "").replace(/[^\d]/g, "")
          const status = String(s.status || "").toLowerCase()
          if (!phone || !status) continue
          updated += await advanceRecipientStatus(tenantId, phone, status)
        } catch (e) {
          console.error("[whatsapp] status callback handling failed:", e)
        }
      }
      return { processed: false, statusUpdates: updated, tenantId: tenantId || undefined, error: "status_callback_processed" }
    }

    // No message and no statuses — nothing to do
    if (!message) {
      return { processed: false, error: "No message in payload" }
    }

    // ─── Multimodal inbound: extract customer phone + text content ────────────
    // Customer phone is on `message.from` for all inbound message types. Some
    // test/dev payloads omit it; fall back to `contacts[0].wa_id` if present.
    const contacts = value?.contacts
    const customerPhone = String(
      message.from || (Array.isArray(contacts) && contacts[0]?.wa_id) || ""
    ).replace(/[^\d]/g, "")

    if (!customerPhone) {
      return { processed: false, error: "No customer phone in payload" }
    }

    const tenantId = await findTenantIdByPhoneNumberId(phoneNumberId)
    if (!tenantId) {
      return {
        processed: false,
        customerPhone,
        error: "No tenant found for this WhatsApp Business number.",
      }
    }

    // Find the tenant's active chatbot
    const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true } })
    if (!chatbot) {
      return {
        processed: false,
        tenantId,
        customerPhone,
        error: "No active chatbot configured for this tenant.",
      }
    }

    // Load tenant plan + status
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, planTier: true, status: true, queryCountMonth: true, name: true, businessType: true, whatsappNumber: true },
    })
    if (!tenant || tenant.status !== "active") {
      return {
        processed: false,
        tenantId,
        chatbotId: chatbot.id,
        customerPhone,
        error: "Tenant is not active.",
      }
    }
    const plan = getPlanConfig(tenant.planTier)

    // Plan limit check — fall back to the chatbot's fallback message
    if (tenant.queryCountMonth >= plan.queryLimit) {
      await sendMessage(customerPhone, chatbot.fallbackMsg, chatbot.id)
      return {
        processed: true,
        tenantId,
        chatbotId: chatbot.id,
        customerPhone,
        responseMessage: chatbot.fallbackMsg,
        responseSent: true,
        error: "Monthly query limit reached.",
      }
    }

    // ─── Dispatch on message type ─────────────────────────────────────────────
    // Each handler extracts a `userText` to feed into ragQuery(). Media-bearing
    // messages (image / audio / document) are downloaded and run through the
    // appropriate extraction pipeline (VLM OCR / ASR / document extraction).
    const inboundType: string = message.type || "unknown"
    let userText = ""
    let locationData:
      | { latitude: number; longitude: number; address?: string; name?: string }
      | null = null
    let multimodalNote: string | undefined

    switch (inboundType) {
      case "text": {
        userText = String(message.text?.body || "")
        break
      }
      case "image": {
        const caption = String(message.image?.caption || "")
        const mediaId = String(message.image?.id || "")
        const mime = String(message.image?.mime_type || "image/jpeg")
        if (mediaId) {
          try {
            const dl = await downloadMedia(mediaId, tenantId)
            if (!dl || dl!.buffer.length === 0) {
              // Dev mode or empty download — use caption as user text
              userText = caption || "I sent an image. Please describe what I should look at."
            } else {
              const ocr = await ocrImage(dl!.buffer, mime, "WhatsApp customer image")
              userText = [caption, ocr.text].filter(Boolean).join("\n\n")
            }
          } catch (e: any) {
            console.error("[whatsapp] inbound image OCR failed:", e?.message)
            userText = caption || "I sent an image — please describe what you need help with."
            multimodalNote = `OCR failed: ${e?.message || e}`
          }
        } else {
          userText = caption || "[Image received without caption]"
        }
        break
      }
      case "document": {
        const caption = String(message.document?.caption || "")
        const mediaId = String(message.document?.id || "")
        const filename = String(message.document?.filename || "document")
        const mime = String(message.document?.mime_type || "application/octet-stream")
        if (mediaId) {
          try {
            const dl = await downloadMedia(mediaId, tenantId)
            if (!dl || dl!.buffer.length === 0) {
              userText = caption || `I shared a document (${filename}).`
            } else {
              const extracted = await extractText(
                dl!.buffer,
                filename || `file.${mimeToExt(mime)}`
              )
              userText = [caption, extracted.text].filter(Boolean).join("\n\n")
            }
          } catch (e: any) {
            console.error("[whatsapp] inbound document extraction failed:", e?.message)
            userText = caption || `I shared a document (${filename}).`
            multimodalNote = `Document extraction failed: ${e?.message || e}`
          }
        } else {
          userText = caption || `[Document received: ${filename}]`
        }
        break
      }
      case "audio": {
        const mediaId = String(message.audio?.id || "")
        const mime = String(message.audio?.mime_type || "audio/ogg")
        if (mediaId) {
          try {
            const dl = await downloadMedia(mediaId, tenantId)
            if (!dl || dl!.buffer.length === 0) {
              userText = "[Voice note received — transcription unavailable in dev mode]"
            } else {
              const transcript = await transcribeAudio(dl!.buffer, mime)
              userText = transcript || "[Voice note received — could not transcribe]"
            }
          } catch (e: any) {
            console.error("[whatsapp] inbound audio ASR failed:", e?.message)
            userText = "[Voice note received — transcription failed]"
            multimodalNote = `ASR failed: ${e?.message || e}`
          }
        } else {
          userText = "[Voice note received]"
        }
        break
      }
      case "video": {
        // Video understanding is a Phase 5+ feature — for now, reply with a
        // helpful text message asking the customer to send a text or image.
        await sendMessage(
          customerPhone,
          "Thanks for the video! I can't process videos yet — please send a text message or an image of what you'd like help with.",
          chatbot.id,
        )
        return {
          processed: true,
          tenantId,
          chatbotId: chatbot.id,
          customerPhone,
          userMessage: "[video]",
          responseMessage: "I can't process videos yet — please send text or an image.",
          responseSent: true,
          dev: WHATSAPP_DEV_MODE,
        }
      }
      case "location": {
        const lat = Number(message.location?.latitude)
        const lng = Number(message.location?.longitude)
        const address = message.location?.address
        const name = message.location?.name
        if (!isNaN(lat) && !isNaN(lng)) {
          locationData = { latitude: lat, longitude: lng, address, name }
          userText = `I'm at location: ${lat},${lng}${address ? ` (${address})` : ""}. What do you have available nearby?`
        } else {
          userText = "[Location received but coordinates were missing]"
        }
        break
      }
      case "button": {
        // Customer tapped a reply button — the button's `id` carries the action.
        userText = String(message.button?.text || message.button?.payload || "")
        if (!userText) {
          // Fall back to the button ID itself as the user "message"
          userText = String(message.button?.id || "[button reply]")
        }
        break
      }
      case "interactive": {
        // Two sub-types: button_reply and list_reply.
        if (message.interactive?.type === "button_reply") {
          userText = String(message.interactive?.button_reply?.id || "[button reply]")
        } else if (message.interactive?.type === "list_reply") {
          userText = String(message.interactive?.list_reply?.id || "[list reply]")
        } else {
          userText = String(message.interactive?.type || "[interactive reply]")
        }
        break
      }
      case "contacts":
      case "sticker":
      case "reaction":
      case "order":
      case "system":
      case "unknown":
      default: {
        // Unsupported type — reply with a helpful text message instead of erroring.
        await sendMessage(
          customerPhone,
          `Thanks for your message! I can currently handle text, images (for OCR), documents, voice notes, and location. Please send one of those and I'll help you out.`,
          chatbot.id,
        )
        return {
          processed: false,
          tenantId,
          chatbotId: chatbot.id,
          customerPhone,
          error: `Unsupported message type: ${inboundType}`,
        }
      }
    }

    // If we still don't have user text, reply with a generic prompt
    if (!userText || !userText.trim()) {
      userText = "Hello, I'd like to ask a question."
    }

    // ─── R1 Receptionist — Phase 1B: owner-phone detection ──────────────────
    // If the sender's phone matches the tenant's WhatsApp Business number
    // (the owner manages it), treat the message as an owner response to the
    // most recent open AiEscalationLog. Route the response back to the
    // customer via routeOwnerResponse (escalation-service.ts).
    //
    // If there's no open escalation, fall through to the normal flow (the
    // owner's message is treated as a new customer conversation — the owner
    // IS using WhatsApp to test R1 or to message their own bot).
    //
    // Phase 5 will add a `Tenant.ownerPhone` field for the case where the
    // owner uses a different phone than the business WhatsApp number. For
    // Phase 1B, `tenant.whatsappNumber` is the stand-in.
    //
    // Skip this check for non-text message types (status callbacks, image,
    // audio, etc.) — owner responses are always text. Also skip if the
    // tenant has no whatsappNumber configured.
    if (
      tenant.whatsappNumber &&
      inboundType === "text" &&
      normalizePhone(customerPhone) === normalizePhone(tenant.whatsappNumber) &&
      R1_OWNER_RESPONSE_ROUTES_OPEN_ESCALATIONS
    ) {
      try {
        const { routeOwnerResponse } = await import("./r1-receptionist/escalation-service")
        const ownerRouteResult = await routeOwnerResponse({
          tenantId,
          ownerPhone: customerPhone,
          ownerResponse: userText,
        })
        if (ownerRouteResult.routed) {
          // Persist the owner's reply in the escalation's conversation
          // (for audit — the customer already received it via sendMessage
          // inside routeOwnerResponse).
          try {
            const escalation = await db.aiEscalationLog.findUnique({
              where: { id: ownerRouteResult.escalationId! },
              select: { conversationId: true },
            })
            if (escalation) {
              await db.message.create({
                data: {
                  conversationId: escalation.conversationId,
                  role: "assistant", // from the customer's perspective, this is the AI relaying the owner's reply
                  content: `[Owner response] ${userText}`,
                  modelUsed: "r1-escalation-relay",
                },
              })
            }
          } catch (e) {
            console.error("[whatsapp] persist owner relay message failed:", e)
          }

          return {
            processed: true,
            tenantId,
            chatbotId: chatbot.id,
            customerPhone,
            userMessage: userText,
            responseMessage: `[Owner response routed to escalation ${ownerRouteResult.escalationId}]`,
            responseSent: true,
            ownerResponseRouted: true,
            escalationId: ownerRouteResult.escalationId,
            dev: WHATSAPP_DEV_MODE,
          }
        }
        // If not routed (no open escalation), fall through to normal flow.
      } catch (e: any) {
        console.error("[whatsapp] R1 owner response routing failed:", e?.message || e)
        // Fall through to normal flow on error — don't drop the message.
      }
    }

    // Find or create a WhatsApp conversation for this customer
    const customerHash = sha256(customerPhone)
    let conversation = await db.conversation.findFirst({
      where: { tenantId, channel: "whatsapp", customerIdentifierHash: customerHash },
    })
    let conversationWasCreated = false
    if (!conversation) {
      conversation = await db.conversation.create({
        data: {
          tenantId,
          chatbotId: chatbot.id,
          channel: "whatsapp",
          customerIdentifierHash: customerHash,
          sessionId: `wa_${customerPhone}_${Date.now()}`,
        },
      })
      conversationWasCreated = true
    }

    // Load conversation history (last 6 messages for context)
    const history = await db.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { role: true, content: true },
    })
    history.reverse()

    // Persist the user message (with multimodal context if applicable)
    const userMessageToPersist = multimodalNote
      ? `${userText}\n\n[Note: ${multimodalNote}]`
      : userText
    const userMessage = await db.message.create({
      data: { conversationId: conversation.id, role: "user", content: userMessageToPersist },
      select: { id: true, role: true, content: true, createdAt: true, conversationId: true },
    })

    // ─── Phase 8 — emit conversation.created + message.created events ─────────
    ;(async () => {
      try {
        const { emitEvent } = await import("./event-emitter")
        if (conversationWasCreated) {
          await emitEvent(tenantId, "conversation.created", {
            conversation: {
              id: conversation.id,
              channel: conversation.channel,
              sessionId: conversation.sessionId,
            },
          })
        }
        await emitEvent(tenantId, "message.created", {
          message: {
            id: userMessage.id,
            conversationId: conversation.id,
            role: userMessage.role,
            content: userMessage.content,
            createdAt: userMessage.createdAt.toISOString(),
          },
          conversation: {
            id: conversation.id,
            channel: conversation.channel,
          },
          channel: { type: "whatsapp" },
        })
      } catch (e: any) {
        console.error("[whatsapp-service] emitEvent failed:", e?.message || e)
      }
    })()

    // ─── Phase 5 — AI agent lifecycle (WhatsApp inbound) ─────────────────────
    // The AI agent decides whether to respond to this customer message +
    // applies the response delay + cooldown. If the AI should not respond
    // (acknowledgment, paused), we skip ragQuery entirely — no WhatsApp
    // reply is sent. The webhook still returns 200 (Meta requires 200
    // within ~25s).
    let aiAgentLifecycle: { finishComposing: () => Promise<void> } | null = null
    try {
      const { runLifecycleForCustomerMessage } = await import("./ai-agent-service")
      const lifecycle = await runLifecycleForCustomerMessage({
        tenantId,
        conversationId: conversation.id,
        message: userText,
      })
      if (lifecycle.action === "skip" || lifecycle.action === "paused") {
        // Skip the AI reply — log + return without sending.
        console.log(`[whatsapp] AI agent skipped response (${lifecycle.action}): ${lifecycle.reason}`)
        return {
          processed: true,
          tenantId,
          chatbotId: chatbot.id,
          conversationId: conversation.id,
          customerPhone,
          userMessage: userText,
          responseMessage: "",
          responseSent: false,
          aiAgentSkipped: true,
          aiAgentReason: lifecycle.reason,
          dev: WHATSAPP_DEV_MODE,
        }
      }
      aiAgentLifecycle = { finishComposing: lifecycle.finishComposing }
    } catch (e: any) {
      console.error("[whatsapp] AI agent lifecycle failed:", e?.message || e)
    }

    // ─── R7 Personal Assistant — Phase 1A: Check if the sender is the owner ──
    // If the sender's phone matches Tenant.ownerPhone AND R7 is active, route
    // to R7's Conversation Manager (handleOwnerMessage) instead of R1. The
    // owner talks to R7 (their AI Chief of Staff); customers talk to R1 (the
    // receptionist). This check is BEFORE the R1 routing so the owner never
    // hits the customer-facing flow.
    //
    // If R7 is NOT active (AiEmployeeRoleConfig.roleId="R7".isActive=false),
    // the owner's message falls through to R1 (or the old ragQuery) — backward
    // compatible.
    try {
      const ownerCheck = await db.tenant.findUnique({
        where: { id: tenantId },
        select: { ownerPhone: true },
      })
      if (ownerCheck?.ownerPhone) {
        const normalizedSender = (customerPhone || "").replace(/[^\d]/g, "")
        const normalizedOwner = ownerCheck.ownerPhone.replace(/[^\d]/g, "")
        if (normalizedSender && normalizedOwner && normalizedSender === normalizedOwner) {
          // ─── Owner message → check if R7 is active
          const r7Active = await db.aiEmployeeRoleConfig.findFirst({
            where: { tenantId, roleId: "R7", isActive: true },
          })
          if (r7Active) {
            // Route to R7 Conversation Manager
            // Phase 4: for image/audio/document inbound, capture the media ID
            // so R7's voice/document handlers can download the raw media (for
            // re-transcription, VLM analysis, etc.). For text/button/interactive
            // inbound, the mediaId is null.
            const r7MediaId =
              inboundType === "image" ? String(message.image?.id || "") :
              inboundType === "audio" ? String(message.audio?.id || "") :
              inboundType === "document" ? String(message.document?.id || "") :
              ""
            try {
              const { handleOwnerMessage } = await import("./r7-assistant/conversation-manager")
              await handleOwnerMessage({
                tenantId,
                conversationId: conversation.id,
                ownerPhone: customerPhone,
                message: r7MediaId || userText, // prefer the media ID for media-bearing messages
                channel: "whatsapp",
                isInteractiveReply: inboundType === "interactive",
                interactiveReplyId:
                  inboundType === "interactive"
                    ? (message.interactive?.list_reply?.id ||
                      message.interactive?.button_reply?.id)
                    : undefined,
                mediaType: inboundType as any,
              })
              // Persist a placeholder assistant message
              try {
                await db.message.create({
                  data: {
                    conversationId: conversation.id,
                    role: "assistant",
                    content: `[R7 handled — owner message]`,
                    modelUsed: "r7-conversation-manager",
                  },
                })
              } catch {}
              await db.conversation.update({
                where: { id: conversation.id },
                data: {
                  lastMessageAt: new Date(),
                  messageCount: { increment: 2 },
                },
              })
              return {
                processed: true,
                tenantId,
                chatbotId: chatbot.id,
                conversationId: conversation.id,
                customerPhone,
                userMessage: userText,
                responseMessage: "",
                responseSent: true,
                dev: WHATSAPP_DEV_MODE,
              }
            } catch (e: any) {
              console.error("[whatsapp] R7 Conversation Manager failed:", e?.message || e)
              // Fall through to R1 on R7 error
            }
          }
        }
      }
    } catch (e: any) {
      console.error("[whatsapp] R7 owner routing check failed:", e?.message || e)
      // Fall through to R1 on error
    }

    // ─── R1 Receptionist — Phase 1A: route through the R1 Conversation ─────────
    // Manager if R1 is active for this tenant. The Conversation Manager
    // detects intent + dispatches to the FAQ handler (calls ragQuery) or
    // to booking/order/waitlist/escalation stubs (escalate to owner — real
    // flows in Phase 2/3/4/1B). If R1 is NOT active, fall through to the
    // existing ragQuery call below (backward compat for non-R1 tenants).
    //
    // Critical: keep the AI agent lifecycle's `finishComposing` call for
    // BOTH branches (R1 + non-R1) — it sets the AI agent state to
    // "composing" → "answered" for the dashboard's real-time view.
    const r1Active = await db.aiEmployeeRoleConfig.findFirst({
      where: { tenantId, roleId: "R1", isActive: true },
    })
    if (r1Active) {
      let r1Result: { responseSent: boolean; escalated: boolean; intent: string } | null = null
      try {
        r1Result = await handleCustomerMessage({
          tenantId,
          conversationId: conversation.id,
          customerPhone,
          message: userText,
          channel: "whatsapp",
          isInteractiveReply: inboundType === "interactive",
          interactiveReplyId:
            inboundType === "interactive"
              ? (message.interactive?.list_reply?.id ||
                message.interactive?.button_reply?.id)
              : undefined,
          mediaType: inboundType as any,
        })
      } catch (e: any) {
        console.error("[whatsapp] R1 Conversation Manager failed:", e?.message || e)
        // Fall through to ragQuery on R1 error — better to give the customer
        // a generic answer than to silently drop the message.
      }
      if (r1Result) {
        // Persist a placeholder assistant message so the conversation
        // history shows R1 handled this turn. The actual response was
        // sent by sendResponse inside handleCustomerMessage.
        try {
          await db.message.create({
            data: {
              conversationId: conversation.id,
              role: "assistant",
              content: `[R1 handled — intent: ${r1Result.intent}, escalated: ${r1Result.escalated}]`,
              modelUsed: "r1-conversation-manager",
            },
          })
        } catch (e) {
          console.error("[whatsapp] persist R1 placeholder message failed:", e)
        } finally {
          if (aiAgentLifecycle) await aiAgentLifecycle.finishComposing()
        }
        await db.conversation.update({
          where: { id: conversation.id },
          data: {
            lastMessageAt: new Date(),
            messageCount: { increment: 2 },
            escalated: r1Result.escalated ? true : undefined,
          },
        })
        db.tenant.update({
          where: { id: tenantId },
          data: { queryCountMonth: { increment: 1 } },
        }).catch(() => {})
        logEvent({
          tenantId,
          chatbotId: chatbot.id,
          eventType: r1Result.escalated ? "r1_escalated" : "r1_handled",
          properties: {
            channel: "whatsapp",
            inboundType,
            intent: r1Result.intent,
            escalated: r1Result.escalated,
          },
        }).catch(() => {})
        // Opt-out detection (same as the non-R1 path below — applies to
        // R1-handled messages too).
        try {
          const { detectOptOutPhrase, addOptOut } = await import("./safe-send-service")
          const optOutPhrase = detectOptOutPhrase(userText || "", true)
          if (optOutPhrase) {
            await addOptOut(tenantId, customerPhone, "whatsapp", optOutPhrase, conversation.contactId || undefined)
          }
        } catch (e) {
          // best-effort opt-out detection
        }
        return {
          processed: true,
          tenantId,
          chatbotId: chatbot.id,
          conversationId: conversation.id,
          customerPhone,
          userMessage: userText,
          responseMessage: `[R1 handled — intent: ${r1Result.intent}]`,
          responseSent: r1Result.responseSent,
          dev: WHATSAPP_DEV_MODE,
        }
      }
    }

    // Run the RAG query with rich-response mode enabled so the LLM can emit
    // carousels / product cards / buttons when the answer benefits from them.
    const result = await ragQuery({
      chatbot,
      tenantId,
      message: userText,
      plan,
      history: history.map((m) => ({ role: m.role, content: m.content })),
      customerIdentifier: customerHash,
      channel: "whatsapp",
      businessName: tenant.name,
      businessType: tenant.businessType,
      richResponse: true,
      // Phase 0 root cause #8: WhatsApp is a customer-facing channel —
      // owner-command heuristic must NOT fire here.
      isAuthenticated: false,
    })

    // Persist the assistant message (Phase 5: persist persistedResponse
    // when groundedness failed on a streamed response — the fallback is
    // what the customer should see, not the streamed hallucination).
    try {
      await db.message.create({
        data: {
          conversationId: conversation.id,
          role: "assistant",
          content: result.persistedResponse || result.response,
          modelUsed: result.modelUsed,
          responseMs: result.responseMs,
          cacheHit: result.cached,
          confidence: result.confidence,
        },
      })
    } finally {
      if (aiAgentLifecycle) await aiAgentLifecycle.finishComposing()
    }
    await db.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        messageCount: { increment: 2 },
        escalated: result.escalated ? true : undefined,
      },
    })
    db.tenant.update({
      where: { id: tenantId },
      data: { queryCountMonth: { increment: 1 } },
    }).catch(() => {})
    logEvent({
      tenantId,
      chatbotId: chatbot.id,
      eventType: result.fallback ? "query_fallback" : "query_answered",
      properties: {
        channel: "whatsapp",
        inboundType,
        responseMs: result.responseMs,
        modelUsed: result.modelUsed,
        cacheHit: result.cached,
        confidence: result.confidence,
        sources: result.sources.length,
        escalated: result.escalated,
        ...(multimodalNote ? { multimodalNote } : {}),
      },
    }).catch(() => {})

    // ─── Send the response back via WhatsApp ────────────────────────────────────
    // If the RAG returned a RichResponse with rich blocks / suggestions / cta,
    // send each as a separate WhatsApp message via the channel adapter. Otherwise
    // (plain-text response), fall back to the original sendMessage() path.
    //
    // ─── Phase 7 — Safe-send routing (requirement 12 — no bypass) ────────────
    // Every outbound AI Agent reply MUST go through safe-send-service.safeSend.
    // If safeSend returns { sent: false }, the customer-facing WhatsApp push
    // is dropped with the reason logged. The assistant message is already
    // persisted in the DB above; the safe-send layer only governs whether
    // the actual WhatsApp Cloud API call happens. Replies within an
    // EXISTING conversation — isNewContact=false — so the new_chat_lock
    // carve-out applies.
    const { safeSend, detectOptOutPhrase, addOptOut } = await import("./safe-send-service")
    const rich = result.rich
    let send: SendMessageResult | SendRichResponseResult
    if (rich && (rich.rich?.length || rich.suggestions?.length || rich.cta)) {
      // Rich responses need the channel adapter (which sends each block as a
      // separate WhatsApp API call). Route through safeSend for the FIRST
      // block to enforce caps / restrictions, then send the rest directly
      // (the cap check on the first block is enough — the per-block sends
      // are part of the same logical reply).
      const firstBlockOk = await safeSend(tenantId, {
        to: customerPhone,
        message: result.response || "[rich response]",
        channel: "whatsapp",
        source: "ai_agent",
        conversationId: conversation.id,
        isNewContact: false,
        ...(conversation.connectedChannelId ? { connectedChannelId: conversation.connectedChannelId } : {}),
      })
      if (firstBlockOk.sent) {
        send = await sendRichResponse(customerPhone, rich, tenantId, chatbot.id)
      } else {
        console.warn(`[whatsapp] AI agent rich reply blocked by safe-send (reason=${firstBlockOk.reason}) to ${customerPhone}`)
        send = { success: false, error: `safe-send blocked: ${firstBlockOk.reason}` } as SendMessageResult
      }
    } else {
      const safeResult = await safeSend(tenantId, {
        to: customerPhone,
        message: result.response,
        channel: "whatsapp",
        source: "ai_agent",
        conversationId: conversation.id,
        isNewContact: false,
        ...(conversation.connectedChannelId ? { connectedChannelId: conversation.connectedChannelId } : {}),
      })
      if (safeResult.sent) {
        send = await sendMessage(customerPhone, result.response, chatbot.id)
      } else {
        console.warn(`[whatsapp] AI agent reply blocked by safe-send (reason=${safeResult.reason}) to ${customerPhone}`)
        send = { success: false, error: `safe-send blocked: ${safeResult.reason}` } as SendMessageResult
      }
    }

    // ─── Phase 7 — Opt-out detection (requirement 11) ─────────────────────────
    // If the customer's inbound message matched an opt-out phrase, persist
    // an OptOutRecord so future broadcasts auto-exclude them. The check is
    // loose-substring so "Please STOP sending me" still fires.
    const optOutPhrase = detectOptOutPhrase(userText || "", true)
    if (optOutPhrase) {
      try {
        await addOptOut(tenantId, customerPhone, "whatsapp", optOutPhrase, conversation.contactId || undefined)
      } catch (e) {
        console.error("[whatsapp] opt-out record persist failed:", e)
      }
    }

    // ─── Location inbound: send a thank-you reply AFTER the main response ────
    if (locationData) {
      await sleep(SEND_INTER_MESSAGE_DELAY_MS)
      await sendMessage(
        customerPhone,
        "Thanks for sharing your location! We deliver within 5km.",
        chatbot.id,
      )
    }

    // Industry capture (same pipeline as /query — restaurant reservation,
    // medical prescription, salon appointment, etc.) for 4+ msg convos
    const updatedMsgCount = conversation.messageCount + 2
    if (updatedMsgCount >= 4) {
      try {
        const { captureIndustryEntity, isSupportedIndustry } = await import("./industry-capture")
        if (isSupportedIndustry(tenant.businessType)) {
          await captureIndustryEntity({
            conversationId: conversation.id,
            tenantId,
            businessType: tenant.businessType,
            businessName: tenant.name,
            autoCapture: true,
          })
        }
      } catch (e) {
        console.error("[whatsapp] industry capture failed:", e)
      }
    }

    // Phase 3 — Fire automation rules fire-and-forget. Don't block the
    // webhook response on automation; Meta requires 200 within ~25s.
    ;(async () => {
      try {
        const { evaluateRules } = await import("./automation-engine")
        await evaluateRules(tenantId, {
          type: "message_received",
          conversationId: conversation.id,
          messageId: userMessage.id,
          message: userText,
          channel: "whatsapp",
          connectedChannelId: conversation.connectedChannelId || undefined,
          customerPhone,
          customerIdentifierHash: customerHash,
        })
      } catch (e) {
        console.error("[whatsapp] automation engine failed:", e)
      }
    })()

    return {
      processed: true,
      tenantId,
      chatbotId: chatbot.id,
      conversationId: conversation.id,
      customerPhone,
      userMessage: userText,
      responseMessage: result.response,
      responseSent: send.success,
      dev: WHATSAPP_DEV_MODE,
    }
  } catch (e: any) {
    return { processed: false, error: `receiveMessage failed: ${e?.message || String(e)}` }
  }
}

// ─── Transcribe an audio buffer via Z.AI ASR ──────────────────────────────────
// Used for inbound WhatsApp voice notes. Falls back to a placeholder string
// if the ASR service is unavailable (e.g. network error or SDK missing).
let zaiAsrInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZaiForAsr() {
  if (!zaiAsrInstance) {
    zaiAsrInstance = await ZAI.create()
  }
  return zaiAsrInstance
}

export async function transcribeAudio(
  audioBuffer: Buffer,
  mime: string
): Promise<string> {
  try {
    const zai = await getZaiForAsr()
    // Per Z.AI SDK contract (docs/RESEARCH-CHATBOT-ARCHITECTURE.md §9 appendix):
    // audio.asr.create accepts a base64-encoded file payload. The SDK's TS types
    // don't expose audio.asr yet, so we cast to any to call the runtime method.
    void mime // mime reserved for future codec-aware transcription hints
    const r = await (zai as any).audio.asr.create({
      file_base64: audioBuffer.toString("base64"),
    })
    const transcript: string = (r?.text || "").trim()
    if (transcript) return transcript
    return ""
  } catch (e: any) {
    console.error("[whatsapp] ASR transcription failed:", e?.message)
    return ""
  }
}

// ─── Mime → extension helper (for downloaded inbound documents) ───────────────
function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/wav": "wav",
    "video/mp4": "mp4",
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/msword": "doc",
    "application/vnd.ms-excel": "xls",
    "text/plain": "txt",
  }
  return map[mime] || "bin"
}

// Alias for callers that use the higher-level "sendWhatsAppMessage" name
// (salon-membership, salon-billing, etc.). Same semantics as sendMessage.
export const sendWhatsAppMessage = sendMessage
export type { SendMessageResult as SendWhatsAppMessageResult }
