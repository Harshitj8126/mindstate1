import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { checkQRScanStatus } from "@/lib/channel-service"

// ─── GET /api/v1/channels/[id]/qr-status ────────────────────────────────────
// Polled by the frontend every ~2 seconds while a QR is on screen. Returns
// the current status + (if still valid) the QR payload so the frontend can
// re-render after a refresh. If the QR has expired, transitions the channel
// to "needs_attention" + returns { expired: true } so the frontend can show
// a "Refresh QR" button.
//
// Only valid for type=whatsapp_qr channels.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const status = await checkQRScanStatus(auth.tenant.id, id)
  return json({ ...status, channelId: id })
}
