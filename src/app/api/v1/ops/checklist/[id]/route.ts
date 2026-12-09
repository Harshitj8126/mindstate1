import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── PATCH /api/v1/ops/checklist/[id] ────────────────────────────────────────
// Toggle completion status or update task text.
// Body: { isCompleted?: boolean, task?: string, category?: string }
const patchSchema = z.object({
  isCompleted: z.boolean().optional(),
  task: z.string().min(1).max(200).optional(),
  category: z.enum(["opening", "operations", "closing", "marketing", "general"]).optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.dailyChecklistItem.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Checklist item not found", 404)

  const data: any = {}
  if (parsed.data.task !== undefined) data.task = parsed.data.task
  if (parsed.data.category !== undefined) data.category = parsed.data.category
  if (parsed.data.isCompleted !== undefined) {
    data.isCompleted = parsed.data.isCompleted
    data.completedAt = parsed.data.isCompleted ? new Date() : null
    data.completedBy = parsed.data.isCompleted ? ctx.user.id : null
  }

  const updated = await db.dailyChecklistItem.update({ where: { id }, data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: {
      action: parsed.data.isCompleted !== undefined ? "checklist_toggled" : "checklist_updated",
      itemId: id,
      isCompleted: parsed.data.isCompleted,
    },
  }).catch(() => {})

  return json({ item: updated })
}

// ─── DELETE /api/v1/ops/checklist/[id] ───────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.dailyChecklistItem.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Checklist item not found", 404)

  await db.dailyChecklistItem.delete({ where: { id } })
  return json({ success: true })
}
