import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getChannelHealth, disconnectChannel } from "@/lib/channel-service"

// ─── GET /api/v1/channels/[id] ──────────────────────────────────────────────
// Returns the channel's current health snapshot. Lazily transitions an
// expired-QR channel from "connecting" → "needs_attention" so the dashboard
// sees the right state on next poll without a separate "tick" endpoint.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const channel = await getChannelHealth(auth.tenant.id, id)
  if (!channel) return errorResponse("Channel not found", 404)
  return json({ channel })
}

// ─── DELETE /api/v1/channels/[id] ──────────────────────────────────────────
// Disconnects the channel. Does NOT delete the row — preserves conversation
// history + lets the owner reconnect later. Sets status to "not_connected",
// clears tokens + QR data, stamps lastDisconnectedAt.
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  const channel = await disconnectChannel(auth.tenant.id, id)
  if (!channel) return errorResponse("Channel not found", 404)
  return json({ channel })
}
