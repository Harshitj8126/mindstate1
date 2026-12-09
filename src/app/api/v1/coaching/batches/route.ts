import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"

// ─── GET /api/v1/coaching/batches ───────────────────────────────────────────
// List batches with filters: course, status, search
// Returns batches + total + byCourse + byStatus aggregates
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "coaching")) {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const search = req.nextUrl.searchParams.get("search")
  const course = req.nextUrl.searchParams.get("course")
  const status = req.nextUrl.searchParams.get("status")

  const where: any = { tenantId: ctx.tenant.id }
  if (course) where.course = course
  if (status) where.status = status
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { course: { contains: search } },
      { teacherName: { contains: search } },
      { timing: { contains: search } },
    ]
  }

  const [batches, total, byCourse, byStatus] = await Promise.all([
    db.coachingBatch.findMany({
      where,
      orderBy: { createdAt: "asc" },
      include: {
        _count: { select: { students: true } },
      },
    }),
    db.coachingBatch.count({ where }),
    db.coachingBatch.groupBy({ by: ["course"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingBatch.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
  ])

  return json({
    batches,
    total,
    byCourse: byCourse.reduce((acc, c) => ({ ...acc, [c.course]: c._count }), {}),
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
  })
}

// ─── POST /api/v1/coaching/batches ──────────────────────────────────────────
const batchSchema = z.object({
  name: z.string().min(1, "Batch name is required"),
  course: z.string().min(1, "Course is required"),
  startDate: z.string().min(1, "Start date is required"),
  endDate: z.string().optional().nullable(),
  timing: z.string().min(1, "Timing is required (e.g. 07:00-10:00)"),
  maxStudents: z.number().int().min(1).max(500).optional(),
  teacherName: z.string().optional().nullable(),
  status: z.enum(["active", "completed", "cancelled"]).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "coaching")) {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = batchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Enforce tenant-unique batch name per course
  const existing = await db.coachingBatch.findFirst({
    where: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      course: parsed.data.course,
    },
  })
  if (existing) {
    return errorResponse("A batch with this name already exists for this course", 409)
  }

  const { startDate, endDate, teacherName, ...rest } = parsed.data
  const batch = await db.coachingBatch.create({
    data: {
      ...rest,
      tenantId: ctx.tenant.id,
      startDate: new Date(startDate),
      endDate: endDate ? new Date(endDate) : null,
      teacherName: teacherName || null,
      maxStudents: parsed.data.maxStudents ?? 30,
    },
    include: { _count: { select: { students: true } } },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_batch_created",
    properties: { batchId: batch.id, name: batch.name, course: batch.course, timing: batch.timing },
  })

  return json({ batch }, 201)
}
