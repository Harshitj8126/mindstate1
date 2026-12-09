import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getChannelHealth } from "@/lib/channel-service"

// ─── GET /api/v1/channels/[id]/health ──────────────────────────────────────
// Returns the channel's current health snapshot — status, statusDetail,
// lastConnectedAt, lastDisconnectedAt, lastHealthCheckAt, syncStatus,
// syncProgress, syncTotal. Same shape as the GET /channels/[id] response
// but without the static config fields (label/phoneNumber/etc.) — meant
// for the dashboard's periodic "health tick" poll that only needs the
// health subset.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const health = await getChannelHealth(auth.tenant.id, id)
  if (!health) return errorResponse("Channel not found", 404)
  return json({ health })
}
