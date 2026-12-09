import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { mergeContacts } from "@/lib/contact-service"

// POST /api/v1/contacts/merge
// Body: { sourceId: string, targetId: string }
//
// Top-level alias for /api/v1/inbox/contacts/merge — merges two contacts
// (same customer identified via different channels). All conversations +
// contact label links move from source to target, blanks are filled in
// from source, then source is deleted.
//
// Owner-only — destructive operation.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can merge contacts", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.sourceId || !body.targetId) {
    return errorResponse("sourceId + targetId are required", 400)
  }
  try {
    const result = await mergeContacts(ctx, body.sourceId, body.targetId)
    return json(result)
  } catch (e: any) {
    const msg = e.message || "Merge failed"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
