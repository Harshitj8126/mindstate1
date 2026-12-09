import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { deleteLabel, deleteContactLabel } from "@/lib/label-service"

// DELETE /api/v1/labels/[id]?kind=conversation|contact
//
// Deletes a label + all its link-table rows (cascade). Defaults to
// conversation label; pass kind=contact to delete a contact label.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const kind = req.nextUrl.searchParams.get("kind") === "contact" ? "contact" : "conversation"
  try {
    if (kind === "contact") {
      await deleteContactLabel(ctx.tenant.id, id)
    } else {
      await deleteLabel(ctx.tenant.id, id)
    }
    return json({ ok: true })
  } catch (e: any) {
    const msg = e.message || "Failed to delete label"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
