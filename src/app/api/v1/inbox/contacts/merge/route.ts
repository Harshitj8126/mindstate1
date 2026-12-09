import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { mergeContacts } from "@/lib/contact-service"

// POST /api/v1/inbox/contacts/merge
// Body: { sourceId: string, targetId: string }
//
// Merges two contacts — when the same customer is identified via different
// channels (e.g. WhatsApp phone + Instagram handle), the user merges them.
// All conversations + contact label links move from source to target. Any
// non-null fields on source fill in blanks on target. Then the source
// contact is deleted.
//
// Only the tenant owner (or a teammate with canManageTeam scope) can merge
// contacts — this is a destructive operation. The route enforces owner-only
// for simplicity in Phase 2; a Phase 3 enhancement could allow canManageTeam.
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
