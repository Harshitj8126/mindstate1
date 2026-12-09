import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { assignConversation } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/assign
// Body: { assigneeId: string | null }   (null = unassign)
//
// Sets or clears the assignee on a conversation. Emits a conversation_update
// SSE event with subtype=assigned.
//
// Validates the assignee is an active teammate in the same tenant.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const assigneeId = body.assigneeId === null || body.assigneeId === undefined ? null : String(body.assigneeId)
  try {
    const result = await assignConversation(ctx, id, assigneeId)
    return json(result)
  } catch (e: any) {
    const msg = e.message || "Failed to assign"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
