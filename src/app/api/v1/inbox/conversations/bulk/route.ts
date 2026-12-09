import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { bulkApplyLabels, bulkAssign, bulkArchive } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/bulk
// Body:
//   { action: "label"|"assign"|"archive", conversationIds: string[], labelIds?: string[], assigneeId?: string|null, archived?: boolean }
//
// Applies a single action to many conversations at once. Server-side scope
// enforcement means scoped teammates can only bulk-act on conversations they
// can see — others are silently skipped (the response includes the count of
// conversations actually updated, so the UI can show "12 of 15 selected
// were labeled" if scope blocked 3).
//
// canUseBulkActions=false in the scope → 403.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  if (!body.action || !Array.isArray(body.conversationIds)) {
    return errorResponse("action + conversationIds[] are required", 400)
  }
  try {
    if (body.action === "label") {
      const result = await bulkApplyLabels(ctx, body.conversationIds, body.labelIds || [])
      return json(result)
    }
    if (body.action === "assign") {
      const result = await bulkAssign(ctx, body.conversationIds, body.assigneeId ?? null)
      return json(result)
    }
    if (body.action === "archive") {
      const result = await bulkArchive(ctx, body.conversationIds, body.archived === true)
      return json(result)
    }
    return errorResponse("Unknown action: " + body.action, 400)
  } catch (e: any) {
    const msg = e.message || "Bulk action failed"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
