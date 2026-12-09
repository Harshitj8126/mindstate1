import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// GET /api/v1/inbox/labels — list all labels for the tenant.
// POST /api/v1/inbox/labels — create a new label (name + color).
// PATCH /api/v1/inbox/labels/[id] — update label name/color.
// DELETE /api/v1/inbox/labels/[id] — delete a label (cascades to ConversationLabelLink).

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const labels = await db.conversationLabel.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, createdAt: true },
  })
  // Also include contact labels — they share the same picker UX.
  const contactLabels = await db.contactLabel.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, createdAt: true },
  })
  return json({ labels, contactLabels })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
    return errorResponse("name is required", 400)
  }
  const color = typeof body.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(body.color) ? body.color : "#145A32"
  try {
    const label = await db.conversationLabel.create({
      data: { tenantId: ctx.tenant.id, name: body.name.trim(), color },
    })
    return json({ label })
  } catch (e: any) {
    // Unique constraint violation → name already exists.
    if (e.code === "P2002") return errorResponse("A label with this name already exists", 409)
    return errorResponse(e.message || "Failed to create label", 400)
  }
}
