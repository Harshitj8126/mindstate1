// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — WHATSAPP BUSINESS API SERVICE (official Meta Cloud API)
// ════════════════════════════════════════════════════════════════════════════
//
// The official WhatsApp Business API as an opt-in upgrade path for larger
// customers. Unlike the QR-based fast lane (unofficial, env-var-based global
// token), the Business API uses per-channel credentials:
//   - phone_number_id (from Meta Business Manager)
//   - waba_id (WhatsApp Business Account ID)
//   - access_token (long-lived system-user token)
//
// Each business connects their own number with their own credentials. The
// send path calls the Meta Cloud API directly with the per-channel token.
//
// Public API:
//   • connectWhatsAppBusiness(tenantId, input) — validate + persist credentials
//   • sendBusinessMessage(tenantId, channelId, to, message) — real send via Meta
//   • sendBusinessTemplateMessage(tenantId, channelId, to, template, lang, components)
//   • listMessageTemplates(tenantId, channelId) — list approved templates from Meta
//   • receiveWhatsAppBusinessMessage(params) — inbound webhook handler
//   • upgradeFromQrToBusiness(tenantId, input) — disconnect QR + connect Business
//   • verifyBusinessWebhook(mode, challenge, verifyToken) — Meta handshake

import { db } from "./db"
import { logEvent } from "./api-helpers"
import { receiveChannelMessage } from "./channel-service"

// ─── Config ──────────────────────────────────────────────────────────────
const META_API_VERSION = process.env.META_API_VERSION || process.env.WHATSAPP_API_VERSION || "v20.0"
const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN || "mindstack_verify_token_dev"

export interface WhatsAppBusinessConfig {
  configured: boolean
  verifyToken: string
  apiVersion: string
}

export function getWhatsAppBusinessConfig(): WhatsAppBusinessConfig {
  return {
    configured: !!META_VERIFY_TOKEN,
    verifyToken: META_VERIFY_TOKEN,
    apiVersion: META_API_VERSION,
  }
}

// ─── Types ──────────────────────────────────────────────────────────────
export interface ConnectWhatsAppBusinessInput {
  phoneNumberId: string // Meta phone_number_id
  wabaId: string // WhatsApp Business Account ID
  accessToken: string // long-lived system-user token
  phoneNumber: string // E.164 business number
  businessId?: string | null // Meta Business Manager ID
  label?: string | null
  chatbotId?: string | null
}

export interface BusinessChannelSummary {
  id: string
  type: string
  label: string | null
  phoneNumber: string | null
  accountId: string | null // phone_number_id
  wabaId: string | null
  businessId: string | null
  status: string
  statusDetail: string | null
  createdAt: string
  lastConnectedAt: string | null
}

function toSummary(row: any): BusinessChannelSummary {
  return {
    id: row.id,
    type: row.type,
    label: row.label,
    phoneNumber: row.phoneNumber,
    accountId: row.accountId,
    wabaId: row.wabaId,
    businessId: row.businessId,
    status: row.status,
    statusDetail: row.statusDetail,
    createdAt: row.createdAt.toISOString(),
    lastConnectedAt: row.lastConnectedAt ? row.lastConnectedAt.toISOString() : null,
  }
}

export interface SendMessageResult {
  success: boolean
  messageId?: string
  error?: string
}

export interface TemplateListResult {
  success: boolean
  templates?: any[]
  error?: string
}

// ─── connectWhatsAppBusiness ──────────────────────────────────────────────
// Validates the credentials by calling the Meta API to fetch the phone
// number's display name + quality rating. If valid, persists the channel.
export async function connectWhatsAppBusiness(
  tenantId: string,
  input: ConnectWhatsAppBusinessInput,
): Promise<{ channel: BusinessChannelSummary; validation: any }> {
  // 1) Validate the credentials by calling the Meta API.
  let validation: any = { ok: false }
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${input.phoneNumberId}`,
      {
        headers: { Authorization: `Bearer ${input.accessToken}` },
      },
    )
    const data = await res.json()
    if (!res.ok) {
      throw new Error(data?.error?.message || `Meta API ${res.status}`)
    }
    validation = {
      ok: true,
      phoneNumberId: input.phoneNumberId,
      displayPhoneNumber: data.display_phone_number,
      verifiedName: data.verified_name,
      qualityRating: data.quality_rating,
    }
  } catch (e: any) {
    throw new Error(`WhatsApp Business API credential validation failed: ${e?.message || String(e)}`)
  }

  // 2) Check for an existing channel with the same phone_number_id — if so,
  //    update it instead of creating a duplicate.
  const existing = await db.connectedChannel.findFirst({
    where: { tenantId, type: "whatsapp_business", accountId: input.phoneNumberId },
  })

  const now = new Date()
  let channel: any
  if (existing) {
    channel = await db.connectedChannel.update({
      where: { id: existing.id },
      data: {
        wabaId: input.wabaId,
        whatsappBusinessToken: input.accessToken,
        businessId: input.businessId ?? null,
        phoneNumber: input.phoneNumber,
        label: input.label ?? existing.label,
        chatbotId: input.chatbotId ?? existing.chatbotId,
        status: "connected",
        statusDetail: `Connected via WhatsApp Business API (${validation.verifiedName})`,
        lastConnectedAt: now,
      },
    })
  } else {
    channel = await db.connectedChannel.create({
      data: {
        tenantId,
        type: "whatsapp_business",
        accountId: input.phoneNumberId,
        wabaId: input.wabaId,
        whatsappBusinessToken: input.accessToken,
        businessId: input.businessId ?? null,
        phoneNumber: input.phoneNumber,
        label: input.label ?? `WhatsApp Business (${validation.verifiedName})`,
        chatbotId: input.chatbotId ?? null,
        status: "connected",
        statusDetail: `Connected via WhatsApp Business API (${validation.verifiedName})`,
        lastConnectedAt: now,
        syncStatus: "completed",
        syncProgress: 0,
        syncTotal: 0,
      },
    })
  }

  await logEvent({
    tenantId,
    eventType: "whatsapp_business_connected",
    properties: {
      channelId: channel.id,
      phoneNumberId: input.phoneNumberId,
      wabaId: input.wabaId,
      verifiedName: validation.verifiedName,
      qualityRating: validation.qualityRating,
    },
  }).catch(() => {})

  return { channel: toSummary(channel), validation }
}

// ─── sendBusinessMessage ─────────────────────────────────────────────────
// Sends a text message via the Meta Cloud API using the per-channel token.
// This is the REAL send path — it calls Meta's API with the channel's own
// access token, NOT the global env-var-based token used by the QR path.
export async function sendBusinessMessage(
  tenantId: string,
  channelId: string,
  to: string,
  message: string,
): Promise<SendMessageResult> {
  const channel = await db.connectedChannel.findFirst({
    where: { id: channelId, tenantId, type: "whatsapp_business", status: "connected" },
    select: { id: true, accountId: true, whatsappBusinessToken: true, phoneNumber: true },
  })
  if (!channel) {
    return { success: false, error: "WhatsApp Business channel not found or not connected" }
  }
  if (!channel.whatsappBusinessToken || !channel.accountId) {
    return { success: false, error: "Channel missing credentials (whatsappBusinessToken or accountId)" }
  }

  const recipient = to.replace(/[^\d]/g, "")
  if (!recipient) return { success: false, error: "Invalid phone number" }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${channel.accountId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${channel.whatsappBusinessToken}`,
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
      return { success: false, error: data?.error?.message || `Meta API ${res.status}` }
    }
    const messageId = data?.messages?.[0]?.id
    await logEvent({
      tenantId,
      eventType: "whatsapp_business_message_sent",
      properties: { channelId, to: recipient, messageId, direction: "outbound" },
    }).catch(() => {})
    return { success: true, messageId }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) }
  }
}

// ─── sendBusinessTemplateMessage ─────────────────────────────────────────
// Sends a pre-approved template message (required for business-initiated
// conversations outside the 24-hour customer service window).
export async function sendBusinessTemplateMessage(
  tenantId: string,
  channelId: string,
  to: string,
  templateName: string,
  languageCode: string,
  components?: any[],
): Promise<SendMessageResult> {
  const channel = await db.connectedChannel.findFirst({
    where: { id: channelId, tenantId, type: "whatsapp_business", status: "connected" },
    select: { id: true, accountId: true, whatsappBusinessToken: true },
  })
  if (!channel || !channel.whatsappBusinessToken || !channel.accountId) {
    return { success: false, error: "Channel not found or missing credentials" }
  }
  const recipient = to.replace(/[^\d]/g, "")
  if (!recipient) return { success: false, error: "Invalid phone number" }

  try {
    const body: any = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "template",
      template: {
        name: templateName,
        language: { code: languageCode },
        ...(components ? { components } : {}),
      },
    }
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${channel.accountId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${channel.whatsappBusinessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    )
    const data = await res.json()
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Meta API ${res.status}` }
    }
    const messageId = data?.messages?.[0]?.id
    await logEvent({
      tenantId,
      eventType: "whatsapp_business_template_sent",
      properties: { channelId, to: recipient, templateName, languageCode, messageId },
    }).catch(() => {})
    return { success: true, messageId }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) }
  }
}

// ─── listMessageTemplates ────────────────────────────────────────────────
// Lists the approved message templates for the WABA from Meta.
export async function listMessageTemplates(
  tenantId: string,
  channelId: string,
): Promise<TemplateListResult> {
  const channel = await db.connectedChannel.findFirst({
    where: { id: channelId, tenantId, type: "whatsapp_business" },
    select: { id: true, wabaId: true, whatsappBusinessToken: true },
  })
  if (!channel || !channel.wabaId || !channel.whatsappBusinessToken) {
    return { success: false, error: "Channel missing wabaId or whatsappBusinessToken" }
  }
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${channel.wabaId}/message_templates`,
      { headers: { Authorization: `Bearer ${channel.whatsappBusinessToken}` } },
    )
    const data = await res.json()
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Meta API ${res.status}` }
    }
    return { success: true, templates: data?.data || [] }
  } catch (e: any) {
    return { success: false, error: e?.message || String(e) }
  }
}

// ─── receiveWhatsAppBusinessMessage ──────────────────────────────────────
// Inbound webhook handler. Looks up the channel by phone_number_id (the
// receiving number) + delegates to the existing receiveChannelMessage (which
// runs the RAG pipeline + AI agent lifecycle). Returns the conversation +
// the AI response (which the webhook route would push back to WhatsApp via
// sendBusinessMessage in a full implementation).
export async function receiveWhatsAppBusinessMessage(params: {
  wabaPhoneNumberId: string
  from: string
  messageText: string
  messageId: string
  timestamp?: string
}): Promise<{
  conversationId: string
  userMessageId: string
  response: string
  escalated: boolean
  fallback: boolean
  channelId: string
  tenantId: string
  dev?: boolean
}> {
  const channel = await db.connectedChannel.findFirst({
    where: {
      type: "whatsapp_business",
      accountId: params.wabaPhoneNumberId,
      status: "connected",
    },
    select: { id: true, tenantId: true, chatbotId: true },
  })
  if (!channel) {
    throw new Error(`No connected WhatsApp Business channel for phone_number_id ${params.wabaPhoneNumberId}`)
  }

  const result = await receiveChannelMessage({
    tenantId: channel.tenantId,
    channelId: channel.id,
    customerIdentifier: params.from,
    messageText: params.messageText,
    sessionId: params.messageId,
  })

  return {
    ...result,
    channelId: channel.id,
    tenantId: channel.tenantId,
  }
}

// ─── upgradeFromQrToBusiness ──────────────────────────────────────────────
// The upgrade path: disconnect the QR channel + create a new Business API
// channel on the same number. Preserves conversation history (the old
// channel's conversations stay linked to the old channel's id; new
// conversations use the new channel's id). This is the "founder decided"
// path — the QR fast lane stays as the default, but businesses that need
// the official API can upgrade without losing their conversation history.
export async function upgradeFromQrToBusiness(
  tenantId: string,
  input: {
    qrChannelId: string
    phoneNumberId: string
    wabaId: string
    accessToken: string
    phoneNumber: string
    businessId?: string | null
  },
): Promise<{ oldChannel: BusinessChannelSummary; newChannel: BusinessChannelSummary; validation: any }> {
  // 1) Verify the QR channel exists + belongs to this tenant.
  const qrChannel = await db.connectedChannel.findFirst({
    where: { id: input.qrChannelId, tenantId, type: "whatsapp_qr" },
  })
  if (!qrChannel) {
    throw new Error("QR channel not found — cannot upgrade")
  }

  // 2) Validate the Business API credentials (same as connectWhatsAppBusiness).
  let validation: any = { ok: false }
  try {
    const res = await fetch(
      `https://graph.facebook.com/${META_API_VERSION}/${input.phoneNumberId}`,
      { headers: { Authorization: `Bearer ${input.accessToken}` } },
    )
    const data = await res.json()
    if (!res.ok) throw new Error(data?.error?.message || `Meta API ${res.status}`)
    validation = {
      ok: true,
      phoneNumberId: input.phoneNumberId,
      displayPhoneNumber: data.display_phone_number,
      verifiedName: data.verified_name,
      qualityRating: data.quality_rating,
    }
  } catch (e: any) {
    throw new Error(`WhatsApp Business API credential validation failed: ${e?.message || String(e)}`)
  }

  // 3) Disconnect the QR channel (preserves history — conversations stay).
  const now = new Date()
  const oldChannel = await db.connectedChannel.update({
    where: { id: input.qrChannelId },
    data: {
      status: "disconnected",
      statusDetail: "Upgraded to WhatsApp Business API",
      lastDisconnectedAt: now,
    },
  })

  // 4) Create the new Business API channel.
  const newChannelRow = await db.connectedChannel.create({
    data: {
      tenantId,
      type: "whatsapp_business",
      accountId: input.phoneNumberId,
      wabaId: input.wabaId,
      whatsappBusinessToken: input.accessToken,
      businessId: input.businessId ?? null,
      phoneNumber: input.phoneNumber,
      label: `WhatsApp Business (${validation.verifiedName})`,
      chatbotId: qrChannel.chatbotId, // carry over the chatbot binding
      status: "connected",
      statusDetail: `Upgraded from QR on ${now.toISOString()} (${validation.verifiedName})`,
      lastConnectedAt: now,
      syncStatus: "completed",
      syncProgress: 0,
      syncTotal: 0,
    },
  })

  await logEvent({
    tenantId,
    eventType: "whatsapp_business_upgraded_from_qr",
    properties: {
      oldChannelId: input.qrChannelId,
      newChannelId: newChannelRow.id,
      phoneNumberId: input.phoneNumberId,
      wabaId: input.wabaId,
      verifiedName: validation.verifiedName,
    },
  }).catch(() => {})

  return {
    oldChannel: toSummary(oldChannel),
    newChannel: toSummary(newChannelRow),
    validation,
  }
}

// ─── verifyBusinessWebhook ────────────────────────────────────────────────
// Meta webhook verification handshake. Meta sends GET with hub.mode=subscribe
// (or "subscribe") + hub.verify_token + hub.challenge. We return the
// challenge if the verify token matches.
export function verifyBusinessWebhook(
  mode: string | null,
  challenge: string | null,
  verifyToken: string | null,
): string | null {
  if (mode === "subscribe" && verifyToken === META_VERIFY_TOKEN) {
    return challenge || ""
  }
  return null
}

// ─── listBusinessChannels ────────────────────────────────────────────────
export async function listBusinessChannels(tenantId: string): Promise<BusinessChannelSummary[]> {
  const rows = await db.connectedChannel.findMany({
    where: { tenantId, type: "whatsapp_business" },
    orderBy: { createdAt: "asc" },
  })
  return rows.map(toSummary)
}
