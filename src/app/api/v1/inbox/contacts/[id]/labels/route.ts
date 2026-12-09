import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { applyContactLabel, removeContactLabel } from "@/lib/label-service"

// POST /api/v1/inbox/contacts/[id]/labels
// Body: { labelId: string }
//
// Tags the contact with a contact-label. Idempotent — re-adding an existing
// label is a no-op (uses upsert). Server-side tenant isolation enforced
// inside applyContactLabel.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (!body.labelId) return errorResponse("labelId is required", 400)
  try {
    await applyContactLabel(ctx.tenant.id, id, body.labelId)
    return json({ ok: true })
  } catch (e: any) {
    const msg = e.message || "Failed to apply contact label"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}

// DELETE /api/v1/inbox/contacts/[id]/labels?labelId=...
//
// Removes a contact-label. Idempotent — removing a label that isn't on the
// contact is a no-op.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const labelId = req.nextUrl.searchParams.get("labelId")
  if (!labelId) return errorResponse("labelId query parameter is required", 400)
  try {
    await removeContactLabel(ctx.tenant.id, id, labelId)
    return json({ ok: true })
  } catch (e: any) {
    const msg = e.message || "Failed to remove contact label"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
