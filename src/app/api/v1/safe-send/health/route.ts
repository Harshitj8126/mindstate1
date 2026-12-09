import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listChannelHealth } from "@/lib/safe-send-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/safe-send/health ─────────────────────────────────────────────
// Returns the ChannelHealth summary for all the tenant's connected channels.
// The dashboard uses this to show "restricted / cap usage / new-number mode"
// indicators per channel.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const channels = await listChannelHealth(ctx.tenant.id)
    return json({ channels, total: channels.length })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to list channel health", 500)
  }
}
