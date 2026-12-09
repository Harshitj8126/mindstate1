import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/coaching/students ──────────────────────────────────────────
// List students with filters: status, batchId, courseName, search
// Returns students + total + byStatus + byCourse aggregates
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const status = req.nextUrl.searchParams.get("status")
  const batchId = req.nextUrl.searchParams.get("batchId")
  const courseName = req.nextUrl.searchParams.get("courseName")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (batchId) where.batchId = batchId
  if (courseName) where.courseName = courseName
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
      { parentName: { contains: search } },
      { parentPhone: { contains: search } },
      { courseName: { contains: search } },
      { batch: { name: { contains: search } } },
    ]
  }

  const [students, total, byStatus, byCourse, batchAgg] = await Promise.all([
    db.coachingStudent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        batch: { select: { id: true, name: true, course: true, timing: true, teacherName: true } },
        _count: { select: { fees: true } },
      },
    }),
    db.coachingStudent.count({ where }),
    db.coachingStudent.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingStudent.groupBy({ by: ["courseName"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingBatch.findMany({
      where: { tenantId: ctx.tenant.id },
      select: { id: true, name: true, course: true, timing: true, maxStudents: true, status: true, teacherName: true, _count: { select: { students: true } } },
      orderBy: { createdAt: "asc" },
    }),
  ])

  return json({
    students,
    total,
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status || "unspecified"]: s._count }), {}),
    byCourse: byCourse.reduce((acc, c) => ({ ...acc, [c.courseName || "unspecified"]: c._count }), {}),
    batches: batchAgg,
  })
}

// ─── POST /api/v1/coaching/students ─────────────────────────────────────────
const studentSchema = z.object({
  name: z.string().min(1, "Student name is required"),
  phone: z.string().min(6, "Valid phone number is required"),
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

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = studentSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Validate batch belongs to tenant if provided
  if (parsed.data.batchId) {
    const batch = await db.coachingBatch.findFirst({
      where: { id: parsed.data.batchId, tenantId: ctx.tenant.id },
    })
    if (!batch) return errorResponse("Batch not found in this institute", 404)

    // Capacity check
    const enrolled = await db.coachingStudent.count({
      where: { batchId: parsed.data.batchId, tenantId: ctx.tenant.id, status: "active" },
    })
    if (batch.maxStudents && enrolled >= batch.maxStudents) {
      return errorResponse(`Batch is at full capacity (${batch.maxStudents} students). Increase max or pick another batch.`, 409)
    }
  }

  const { enrollmentDate, email, parentName, parentPhone, address, courseName, batchId, notes, ...rest } = parsed.data
  const student = await db.coachingStudent.create({
    data: {
      ...rest,
      tenantId: ctx.tenant.id,
      email: email || null,
      parentName: parentName || null,
      parentPhone: parentPhone || null,
      address: address || null,
      courseName: courseName || null,
      batchId: batchId || null,
      notes: notes || null,
      enrollmentDate: enrollmentDate ? new Date(enrollmentDate) : new Date(),
    },
    include: {
      batch: { select: { id: true, name: true, course: true, timing: true, teacherName: true } },
      _count: { select: { fees: true } },
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_student_created",
    properties: {
      studentId: student.id,
      name: student.name,
      courseName: student.courseName,
      batchId: student.batchId,
      totalFees: student.totalFees,
    },
  })

  return json({ student }, 201)
}
