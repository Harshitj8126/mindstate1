// WhatsApp media upload + download — handles the Cloud API media endpoints.
// Phase 3: enables sending images/documents/audio AND receiving images/audio/documents
// from customers via WhatsApp.

import { db } from "./db"

const WHATSAPP_API_BASE = "https://graph.facebook.com/v20.0"

/**
 * Get the WhatsApp access token + phone number ID from the tenant's config.
 */
async function getWhatsAppConfig(tenantId: string): Promise<{ token: string; phoneNumberId: string } | null> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { whatsappNumber: true, status: true },
  })
  if (!tenant || !tenant.whatsappNumber) return null

  // In production, these would come from the tenant's WhatsApp Business config.
  // For dev/testing, check env vars.
  const token = process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_BOT_TOKEN || ""
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || ""

  if (!token || !phoneNumberId) return null
  return { token, phoneNumberId }
}

/**
 * Upload media to WhatsApp servers. Returns the media ID.
 */
export async function uploadMedia(
  fileBuffer: Buffer,
  mimeType: string,
  filename: string,
  tenantId: string,
): Promise<string | null> {
  const config = await getWhatsAppConfig(tenantId)
  if (!config) return null

  try {
    const formData = new FormData()
    formData.append("messaging_product", "whatsapp")
    formData.append("type", mimeType)
    formData.append("file", new Blob([new Uint8Array(fileBuffer)], { type: mimeType }), filename)

    const response = await fetch(`${WHATSAPP_API_BASE}/${config.phoneNumberId}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}` },
      body: formData,
    })

    if (!response.ok) {
      console.error("[whatsapp-media] upload failed:", response.status, await response.text())
      return null
    }

    const data = await response.json()
    return data.id || null
  } catch (err: any) {
    console.error("[whatsapp-media] upload error:", err?.message)
    return null
  }
}

/**
 * Download media from WhatsApp servers by media ID.
 */
export async function downloadMedia(
  mediaId: string,
  tenantId: string,
): Promise<{ buffer: Buffer; mimeType: string; filename: string; size: number } | null> {
  const config = await getWhatsAppConfig(tenantId)
  if (!config) return null

  try {
    // Step 1: Get the media URL
    const metaResponse = await fetch(`${WHATSAPP_API_BASE}/${mediaId}`, {
      headers: { Authorization: `Bearer ${config.token}` },
    })
    if (!metaResponse.ok) {
      console.error("[whatsapp-media] meta fetch failed:", metaResponse.status)
      return null
    }
    const meta = await metaResponse.json()
    const mediaUrl = meta.url
    const mimeType = meta.mime_type || "application/octet-stream"
    const filename = meta.filename || `media_${mediaId}`
    const size = meta.file_size ? parseInt(meta.file_size) : 0

    // Step 2: Download the actual file
    const fileResponse = await fetch(mediaUrl, {
      headers: { Authorization: `Bearer ${config.token}` },
    })
    if (!fileResponse.ok) {
      console.error("[whatsapp-media] file download failed:", fileResponse.status)
      return null
    }

    const arrayBuffer = await fileResponse.arrayBuffer()
    return {
      buffer: Buffer.from(arrayBuffer),
      mimeType,
      filename,
      size: size || arrayBuffer.byteLength,
    }
  } catch (err: any) {
    console.error("[whatsapp-media] download error:", err?.message)
    return null
  }
}

/**
 * Check if WhatsApp media API is configured (token + phone number ID available).
 */
export function isWhatsAppMediaConfigured(): boolean {
  return !!(process.env.WHATSAPP_TOKEN || process.env.WHATSAPP_BOT_TOKEN) &&
         !!process.env.WHATSAPP_PHONE_NUMBER_ID
}
