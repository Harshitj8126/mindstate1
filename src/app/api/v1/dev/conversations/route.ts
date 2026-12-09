import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listConversations } from "@/lib/inbox-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/conversations — list conversations with filters.
//
// Query params (all optional):
//   - channel, connectedChannelId, escalated, archived
//   - assignedTo (userId, "me", or "unassigned")
//   - labelId
//   - search (matches sessionId / message content / contact fields)
//   - page, pageSize (default 1, 20; max 50)

export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "conversations:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const sp = req.nextUrl.searchParams
  const result = await listConversations(ctx, {
    channel: sp.get("channel") || undefined,
    connectedChannelId: sp.get("connectedChannelId") || undefined,
    escalated: sp.get("escalated") === "true" || undefined,
    archived: sp.get("archived") === "true" ? true : sp.get("archived") === "false" ? false : undefined,
    assignedTo: sp.get("assignedTo") || undefined,
    labelId: sp.get("labelId") || undefined,
    search: sp.get("search") || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "20", 10),
  })
  return json(result)
}
