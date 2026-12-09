import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { restartChannel } from "@/lib/channel-service"

// ─── POST /api/v1/channels/[id]/restart ────────────────────────────────────
// Restarts a connected channel that's having issues. Phase 1: transitions
// to "connecting", waits briefly, then transitions back to "connected" if
// the channel has the connection credentials on record (phone number for
// whatsapp_qr, OAuth tokens for instagram). For whatsapp_qr channels that
// have lost their phone number record, falls back to "needs_attention" so
// the owner can re-scan a QR.
//
// Phase 2 (Baileys): this endpoint re-establishes the WebSocket connection.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const channel = await restartChannel(auth.tenant.id, id)
  if (!channel) return errorResponse("Channel not found", 404)
  return json({ channel })
}
