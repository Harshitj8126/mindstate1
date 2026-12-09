import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().min(6).optional(),
  email: z.string().email().optional().nullable(),
  parentName: z.string().optional().nullable(),
  parentPhone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  courseName: z.string().optional().nullable(),
  batchId: z.string().optional().nullable(),
  enrollmentDate: z.string().optional(),
  status: z.enum(["active", "completed", "dropped"]).optional(),
  totalFees: z.number().min(0).optional(),
  feesPaid: z.number().min(0).optional(),
  notes: z.string().optional().nullable(),
})

// ─── GET /api/v1/coaching/students/[id] ──────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const student = await db.coachingStudent.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      batch: { select: { id: true, name: true, course: true, timing: true, teacherName: true, maxStudents: true } },
      fees: { orderBy: { createdAt: "desc" }, take: 50 },
    },
  })
  if (!student) return errorResponse("Student not found", 404)

  return json({ student })
}

// ─── PATCH /api/v1/coaching/students/[id] ────────────────────────────────────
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

  const existing = await db.coachingStudent.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Student not found", 404)

  // Validate batch switch (allow null = unassign)
  if (parsed.data.batchId !== undefined && parsed.data.batchId) {
    const batch = await db.coachingBatch.findFirst({
      where: { id: parsed.data.batchId, tenantId: ctx.tenant.id },
    })
    if (!batch) return errorResponse("Batch not found in this institute", 404)

    // Capacity check when switching batches
    if (parsed.data.batchId !== existing.batchId && parsed.data.status !== "dropped" && existing.status !== "dropped") {
      const enrolled = await db.coachingStudent.count({
        where: { batchId: parsed.data.batchId, tenantId: ctx.tenant.id, status: "active", NOT: { id } },
      })
      if (batch.maxStudents && enrolled >= batch.maxStudents) {
        return errorResponse(`Target batch is at full capacity (${batch.maxStudents} students).`, 409)
      }
    }
  }

  const { enrollmentDate, email, parentName, parentPhone, address, courseName, batchId, notes, ...rest } = parsed.data
  const data: any = { ...rest }
  if (enrollmentDate !== undefined) data.enrollmentDate = new Date(enrollmentDate)
  if (email !== undefined) data.email = email || null
  if (parentName !== undefined) data.parentName = parentName || null
  if (parentPhone !== undefined) data.parentPhone = parentPhone || null
  if (address !== undefined) data.address = address || null
  if (courseName !== undefined) data.courseName = courseName || null
  if (batchId !== undefined) data.batchId = batchId || null
  if (notes !== undefined) data.notes = notes || null

  const student = await db.coachingStudent.update({
    where: { id },
    data,
    include: {
      batch: { select: { id: true, name: true, course: true, timing: true, teacherName: true } },
      _count: { select: { fees: true } },
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_student_updated",
    properties: {
      studentId: id,
      prevStatus: existing.status,
      newStatus: parsed.data.status || existing.status,
      prevBatchId: existing.batchId,
      newBatchId: parsed.data.batchId !== undefined ? parsed.data.batchId : existing.batchId,
    },
  })
  return json({ student })
}

// ─── DELETE /api/v1/coaching/students/[id] ──────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const existing = await db.coachingStudent.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Student not found", 404)

  await db.coachingStudent.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_student_deleted",
    properties: { studentId: id, name: existing.name, phone: existing.phone },
  })
  return json({ success: true })
}
