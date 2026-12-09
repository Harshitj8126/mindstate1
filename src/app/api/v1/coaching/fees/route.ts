import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/coaching/fees ──────────────────────────────────────────────
// List fee records with filters: status, studentId, paymentMode, search
// Returns fee records + total + byStatus + byPaymentMode + collected aggregate
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const studentId = req.nextUrl.searchParams.get("studentId")
  const paymentMode = req.nextUrl.searchParams.get("paymentMode")
  const search = req.nextUrl.searchParams.get("search")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (studentId) where.studentId = studentId
  if (paymentMode) where.paymentMode = paymentMode
  if (search) {
    where.OR = [
      { notes: { contains: search } },
      { student: { name: { contains: search } } },
      { student: { phone: { contains: search } } },
      { student: { parentName: { contains: search } } },
    ]
  }

  const [fees, total, byStatus, byPaymentMode, collectedAgg, pendingAgg, overdueAgg] = await Promise.all([
    db.coachingFeeRecord.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        student: {
          select: {
            id: true, name: true, phone: true, parentName: true, parentPhone: true,
            courseName: true, batch: { select: { id: true, name: true, course: true, timing: true } },
            totalFees: true, feesPaid: true, status: true,
          },
        },
      },
    }),
    db.coachingFeeRecord.count({ where }),
    db.coachingFeeRecord.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingFeeRecord.groupBy({ by: ["paymentMode"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingFeeRecord.aggregate({
      where: { tenantId: ctx.tenant.id, status: "paid" },
      _sum: { amount: true },
    }),
    db.coachingFeeRecord.aggregate({
      where: { tenantId: ctx.tenant.id, status: "pending" },
      _sum: { amount: true },
    }),
    db.coachingFeeRecord.aggregate({
      where: { tenantId: ctx.tenant.id, status: "overdue" },
      _sum: { amount: true },
    }),
  ])

  return json({
    fees,
    total,
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    byPaymentMode: byPaymentMode.reduce((acc, p) => ({ ...acc, [p.paymentMode]: p._count }), {}),
    collected: collectedAgg._sum.amount || 0,
    pending: pendingAgg._sum.amount || 0,
    overdue: overdueAgg._sum.amount || 0,
  })
}

// ─── POST /api/v1/coaching/fees ─────────────────────────────────────────────
const feeSchema = z.object({
  studentId: z.string().min(1, "Student is required"),
  amount: z.number().min(1, "Amount must be greater than 0"),
  paymentDate: z.string().optional(),
  paymentMode: z.enum(["upi", "cash", "card", "netbanking"]).optional(),
  installmentNumber: z.number().int().min(1).optional(),
  status: z.enum(["paid", "pending", "overdue"]).optional(),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = feeSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Validate student belongs to tenant
  const student = await db.coachingStudent.findFirst({
    where: { id: parsed.data.studentId, tenantId: ctx.tenant.id },
    select: { id: true, name: true, totalFees: true, feesPaid: true, status: true, batch: { select: { name: true, course: true } } },
  })
  if (!student) return errorResponse("Student not found in this institute", 404)

  const { paymentDate, dueDate, notes, ...rest } = parsed.data
  const status = parsed.data.status || "paid"

  const fee = await db.coachingFeeRecord.create({
    data: {
      ...rest,
      tenantId: ctx.tenant.id,
      status,
      paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
      dueDate: dueDate ? new Date(dueDate) : null,
      notes: notes || null,
      paymentMode: parsed.data.paymentMode || "upi",
      installmentNumber: parsed.data.installmentNumber ?? 1,
    },
    include: {
      student: {
        select: { id: true, name: true, phone: true, courseName: true, batch: { select: { id: true, name: true, course: true, timing: true } } },
      },
    },
  })

  // If status is "paid", increment the student's feesPaid counter
  if (status === "paid") {
    await db.coachingStudent.update({
      where: { id: student.id },
      data: { feesPaid: { increment: parsed.data.amount } },
    })
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_fee_created",
    properties: {
      feeId: fee.id,
      studentId: student.id,
      studentName: student.name,
      amount: parsed.data.amount,
      installmentNumber: fee.installmentNumber,
      status,
      paymentMode: fee.paymentMode,
    },
  })

  return json({ fee }, 201)
}
