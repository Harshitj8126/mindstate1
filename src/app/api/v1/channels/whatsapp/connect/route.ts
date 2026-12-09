import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateWhatsAppQR } from "@/lib/channel-service"

export const runtime = "nodejs"

// POST /api/v1/channels/whatsapp/connect
// Creates a new WhatsApp QR channel (or returns QR for an existing one)
// The frontend calls this when the user clicks "Connect WhatsApp" in the Channels tab
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    // Check if the tenant already has a whatsapp_qr channel
    let channel = await db.channel.findFirst({
      where: { tenantId: ctx.tenant.id, type: "whatsapp_qr", isActive: true },
    })

    // If no channel exists, create one
    if (!channel) {
      channel = await db.channel.create({
        data: {
          tenantId: ctx.tenant.id,
          type: "whatsapp_qr",
          name: "WhatsApp",
          status: "pending",
          isActive: true,
        },
      })
    }

    // Generate the QR code
    const qrResult = await generateWhatsAppQR(ctx.tenant.id, channel.id)
    if (!qrResult) {
      return errorResponse("Failed to generate QR code", 500)
    }

    return json({
      channelId: channel.id,
      qrCodeData: qrResult.qrCodeData,
      qrExpiresAt: qrResult.qrExpiresAt,
      sessionId: qrResult.sessionId,
      preview: true, // Preview mode — the actual WhatsApp Web connection requires the baileys bridge
    })
  } catch (err: any) {
    return errorResponse(`Failed to connect: ${err?.message || "Unknown error"}`, 500)
  }
}
