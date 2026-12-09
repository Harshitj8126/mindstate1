import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/coaching/dashboard ─────────────────────────────────────────
// Summary: total students, active batches, fees collected / pending / overdue,
//          batches by course, students by status, fees by payment mode,
//          upcoming overdue fees (next 30d), recent fee transactions,
//          top batches by enrollment, total revenue (sum of student.totalFees)
//          and balance outstanding.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const next30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const [
    totalStudents,
    activeStudents,
    byStudentStatus,
    totalBatches,
    activeBatches,
    byBatchCourse,
    byBatchStatus,
    byFeeStatus,
    byPaymentMode,
    collectedAgg,
    pendingAgg,
    overdueAgg,
    monthCollectedAgg,
    overdueRecords,
    recentFees,
    topBatches,
    totalFeesAgg,
    feesPaidAgg,
  ] = await Promise.all([
    db.coachingStudent.count({ where: { tenantId: ctx.tenant.id } }),
    db.coachingStudent.count({ where: { tenantId: ctx.tenant.id, status: "active" } }),
    db.coachingStudent.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingBatch.count({ where: { tenantId: ctx.tenant.id } }),
    db.coachingBatch.count({ where: { tenantId: ctx.tenant.id, status: "active" } }),
    db.coachingBatch.groupBy({ by: ["course"], where: { tenantId: ctx.tenant.id }, _count: true }),
    db.coachingBatch.groupBy({ by: ["status"], where: { tenantId: ctx.tenant.id }, _count: true }),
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
    db.coachingFeeRecord.aggregate({
      where: {
        tenantId: ctx.tenant.id,
        status: "paid",
        paymentDate: { gte: monthStart },
      },
      _sum: { amount: true },
    }),
    db.coachingFeeRecord.findMany({
      where: {
        tenantId: ctx.tenant.id,
        status: { in: ["pending", "overdue"] },
        dueDate: { gte: now, lte: next30 },
      },
      orderBy: { dueDate: "asc" },
      take: 10,
      include: {
        student: {
          select: { id: true, name: true, phone: true, parentName: true, courseName: true, batch: { select: { name: true, course: true } } },
        },
      },
    }),
    db.coachingFeeRecord.findMany({
      where: { tenantId: ctx.tenant.id, status: "paid" },
      orderBy: { paymentDate: "desc" },
      take: 8,
      include: {
        student: { select: { id: true, name: true, phone: true, courseName: true } },
      },
    }),
    db.coachingBatch.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { createdAt: "asc" },
      take: 20,
      include: { _count: { select: { students: true } } },
    }),
    db.coachingStudent.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { totalFees: true },
    }),
    db.coachingStudent.aggregate({
      where: { tenantId: ctx.tenant.id },
      _sum: { feesPaid: true },
    }),
  ])

  const totalCollected = collectedAgg._sum.amount || 0
  const totalPending = pendingAgg._sum.amount || 0
  const totalOverdue = overdueAgg._sum.amount || 0
  const monthCollected = monthCollectedAgg._sum.amount || 0
  const totalFeesBilled = totalFeesAgg._sum.totalFees || 0
  const totalFeesPaid = feesPaidAgg._sum.feesPaid || 0
  const outstanding = totalFeesBilled - totalFeesPaid

  return json({
    summary: {
      totalStudents,
      activeStudents,
      totalBatches,
      activeBatches,
      totalCollected,
      totalPending,
      totalOverdue,
      monthCollected,
      totalFeesBilled,
      totalFeesPaid,
      outstanding,
    },
    byStudentStatus: byStudentStatus.reduce((acc, s) => ({ ...acc, [s.status || "unspecified"]: s._count }), {}),
    byBatchCourse: byBatchCourse.reduce((acc, c) => ({ ...acc, [c.course]: c._count }), {}),
    byBatchStatus: byBatchStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    byFeeStatus: byFeeStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    byPaymentMode: byPaymentMode.reduce((acc, p) => ({ ...acc, [p.paymentMode]: p._count }), {}),
    overdueRecords,
    recentFees,
    topBatches,
  })
}
