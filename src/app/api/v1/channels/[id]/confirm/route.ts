import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { confirmWhatsAppConnection } from "@/lib/channel-service"
import { z } from "zod"

// ─── POST /api/v1/channels/[id]/confirm ────────────────────────────────────
// Confirms a WhatsApp QR-linked connection. Phase 1: the owner scans the
// rendered QR image, sees the WhatsApp "Linked Devices → Link a Device"
// confirmation on their phone, then enters the phone number they just linked
// + clicks "I've scanned it" in the dashboard. This transitions status to
// "connected", stamps lastConnectedAt, clears the QR, and kicks off sync.
//
// Phase 2 (Baileys): this endpoint fires when the WebSocket is established —
// the phoneNumber comes from the Baileys connection state, no manual entry
// needed. The contract stays identical.
const confirmSchema = z.object({
  phoneNumber: z.string().min(4).max(20),
})

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const body = await req.json().catch(() => ({}))
  const parsed = confirmSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const channel = await confirmWhatsAppConnection(auth.tenant.id, id, parsed.data.phoneNumber)
  if (!channel) return errorResponse("Channel not found or not a whatsapp_qr channel", 404)
  return json({ channel })
}
