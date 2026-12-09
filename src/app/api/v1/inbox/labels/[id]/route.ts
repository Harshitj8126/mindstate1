import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// PATCH /api/v1/inbox/labels/[id] — rename / recolor.
// DELETE /api/v1/inbox/labels/[id] — delete.

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const existing = await db.conversationLabel.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Label not found", 404)
  const data: { name?: string; color?: string } = {}
  if (typeof body.name === "string" && body.name.trim()) data.name = body.name.trim()
  if (typeof body.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(body.color)) data.color = body.color
  try {
    const updated = await db.conversationLabel.update({ where: { id }, data })
    return json({ label: updated })
  } catch (e: any) {
    if (e.code === "P2002") return errorResponse("A label with this name already exists", 409)
    return errorResponse(e.message || "Failed to update label", 400)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  // Verify ownership before delete (cascade handles the link table).
  const existing = await db.conversationLabel.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Label not found", 404)
  await db.conversationLabel.delete({ where: { id } })
  return json({ ok: true })
}
