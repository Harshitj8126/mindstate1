import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  course: z.string().min(1).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional().nullable(),
  timing: z.string().min(1).optional(),
  maxStudents: z.number().int().min(1).max(500).optional(),
  teacherName: z.string().optional().nullable(),
  status: z.enum(["active", "completed", "cancelled"]).optional(),
})

// ─── PATCH /api/v1/coaching/batches/[id] ────────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.coachingBatch.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Batch not found", 404)

  // If name or course changing, enforce uniqueness
  if (
    (parsed.data.name && parsed.data.name !== existing.name) ||
    (parsed.data.course && parsed.data.course !== existing.course)
  ) {
    const conflict = await db.coachingBatch.findFirst({
      where: {
        tenantId: ctx.tenant.id,
        name: parsed.data.name || existing.name,
        course: parsed.data.course || existing.course,
        NOT: { id },
      },
    })
    if (conflict) return errorResponse("Another batch already uses this name for this course", 409)
  }

  // If shrinking maxStudents, ensure no overflow
  if (parsed.data.maxStudents !== undefined && parsed.data.maxStudents < existing.maxStudents) {
    const enrolled = await db.coachingStudent.count({
      where: { batchId: id, tenantId: ctx.tenant.id, status: "active" },
    })
    if (enrolled > parsed.data.maxStudents) {
      return errorResponse(`Cannot shrink capacity: ${enrolled} students are already enrolled (max would be ${parsed.data.maxStudents}).`, 409)
    }
  }

  const { startDate, endDate, teacherName, ...rest } = parsed.data
  const data: any = { ...rest }
  if (startDate !== undefined) data.startDate = new Date(startDate)
  if (endDate !== undefined) data.endDate = endDate ? new Date(endDate) : null
  if (teacherName !== undefined) data.teacherName = teacherName || null

  const batch = await db.coachingBatch.update({
    where: { id },
    data,
    include: { _count: { select: { students: true } } },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_batch_updated",
    properties: {
      batchId: id,
      prevStatus: existing.status,
      newStatus: parsed.data.status || existing.status,
    },
  })
  return json({ batch })
}

// ─── DELETE /api/v1/coaching/batches/[id] ──────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const existing = await db.coachingBatch.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { _count: { select: { students: true } } },
  })
  if (!existing) return errorResponse("Batch not found", 404)

  if (existing._count.students > 0) {
    return errorResponse(`Cannot delete batch with ${existing._count.students} enrolled students. Move them to other batches or set batch to "cancelled" instead.`, 409)
  }

  await db.coachingBatch.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_batch_deleted",
    properties: { batchId: id, name: existing.name, course: existing.course },
  })
  return json({ success: true })
}
