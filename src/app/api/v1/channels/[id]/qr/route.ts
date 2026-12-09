import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateWhatsAppQR } from "@/lib/channel-service"

// ─── POST /api/v1/channels/[id]/qr ─────────────────────────────────────────
// Generates (or refreshes) a WhatsApp QR for the channel. Idempotent —
// safe to call repeatedly; each call generates a fresh sessionId + expiry.
// Returns the QR payload (a JSON string the frontend renders as an actual
// scannable QR image) + the sessionId + the expiry timestamp.
//
// Only valid for type=whatsapp_qr channels.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const result = await generateWhatsAppQR(auth.tenant.id, id)
  if (!result) return errorResponse("Channel not found or not a whatsapp_qr channel", 404)
  return json({ ...result })
}
