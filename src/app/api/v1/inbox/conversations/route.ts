import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listConversations, listTeammates } from "@/lib/inbox-service"

// GET /api/v1/inbox/conversations — list conversations for the unified inbox.
//
// Phase 2 — replaces the bare /api/v1/conversations endpoint for the inbox
// UI. Adds: search, channel filter, connectedChannelId filter, assignee
// filter (all|unassigned|me|<userId>), label filter, archived filter,
// per-user unread counts, label badges, customer info from Contact.
//
// Server-side scope enforcement is applied via applyUserScope() inside
// listConversations — scoped teammates cannot reach conversations outside
// their allowed channel/label set, even by direct request.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const result = await listConversations(ctx, {
    search: sp.get("search") || undefined,
    channel: sp.get("channel") || undefined,
    connectedChannelId: sp.get("connectedChannelId") || undefined,
    assignedTo: sp.get("assignedTo") || undefined,
    labelId: sp.get("labelId") || undefined,
    archived: sp.get("archived") !== null ? sp.get("archived") === "true" : undefined,
    escalated: sp.get("escalated") === "true" || undefined,
    page: parseInt(sp.get("page") || "1"),
    pageSize: parseInt(sp.get("pageSize") || "20"),
  })

  // Also include the list of teammates (for the assignment dropdown) + the
  // calling user's scope so the inbox UI can hide controls the user can't use.
  const teammates = await listTeammates(ctx)

  return json({
    conversations: result.conversations,
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
    totalPages: result.totalPages,
    teammates: teammates.map((t) => ({
      id: t.id,
      name: t.name,
      email: t.email,
      role: t.role,
      isActive: t.isActive,
    })),
    // Echo the calling user's scope so the frontend can do client-side gating
    // (e.g. hide the "Send Reply" button when canSendReplies=false). The
    // authoritative enforcement is still server-side.
    meScope: ctx.user.scope,
    meRole: ctx.user.role,
    meId: ctx.user.id,
  })
}
