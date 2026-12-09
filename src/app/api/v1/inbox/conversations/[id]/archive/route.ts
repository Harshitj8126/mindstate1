import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { setArchived } from "@/lib/inbox-service"

// POST /api/v1/inbox/conversations/[id]/archive
// Body: { archived: boolean }
//
// Toggles the conversation's archive flag. Archived conversations are
// excluded from the default list view (the inbox's "archived" filter
// toggles them back on).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const archived = body.archived === true
  try {
    await setArchived(ctx, id, archived)
    return json({ ok: true, isArchived: archived })
  } catch (e: any) {
    const msg = e.message || "Failed to archive"
    const status = /Not authorized|scope/.test(msg) ? 403 : /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
