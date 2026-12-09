import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { forceResync } from "@/lib/channel-service"

// ─── POST /api/v1/channels/[id]/sync ───────────────────────────────────────
// Force a fresh sync of conversations for the channel. Sets syncStatus to
// "syncing" and kicks off a ScheduledJob (jobType="channel_sync") that the
// scheduler picks up. Each tick walks syncProgress forward by 1 until it
// reaches syncTotal.
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await getAuthContext(req)
  if (!auth) return errorResponse("Not authenticated", 401)
  const { id } = await ctx.params
  try {
    const result = await forceResync(auth.tenant.id, id)
    return json({ ...result, channelId: id })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to start sync", 404)
  }
}
