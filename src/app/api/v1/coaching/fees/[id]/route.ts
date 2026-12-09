import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  amount: z.number().min(1).optional(),
  paymentDate: z.string().optional(),
  paymentMode: z.enum(["upi", "cash", "card", "netbanking"]).optional(),
  installmentNumber: z.number().int().min(1).optional(),
  status: z.enum(["paid", "pending", "overdue"]).optional(),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

// ─── PATCH /api/v1/coaching/fees/[id] ───────────────────────────────────────
// Handles full status pipeline pending → paid / overdue → paid
// Adjusts student.feesPaid accordingly when amount or status changes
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

  const existing = await db.coachingFeeRecord.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { student: { select: { id: true, name: true } } },
  })
  if (!existing) return errorResponse("Fee record not found", 404)

  const prevStatus = existing.status
  const prevAmount = existing.amount
  const newStatus = parsed.data.status || prevStatus
  const newAmount = parsed.data.amount ?? prevAmount

  const { paymentDate, dueDate, notes, ...rest } = parsed.data
  const data: any = { ...rest, status: newStatus, amount: newAmount }
  if (paymentDate !== undefined) data.paymentDate = paymentDate ? new Date(paymentDate) : new Date()
  if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null
  if (notes !== undefined) data.notes = notes || null

  // When marking as paid (after being pending/overdue) — auto-stamp paymentDate if missing
  if (newStatus === "paid" && prevStatus !== "paid" && !parsed.data.paymentDate) {
    data.paymentDate = new Date()
  }

  const fee = await db.coachingFeeRecord.update({
    where: { id },
    data,
    include: {
      student: {
        select: { id: true, name: true, phone: true, courseName: true, batch: { select: { id: true, name: true, course: true, timing: true } } },
      },
    },
  })

  // Adjust student.feesPaid counter based on transitions
  const studentId = existing.studentId
  const wasPaid = prevStatus === "paid"
  const isPaid = newStatus === "paid"

  if (!wasPaid && isPaid) {
    // newly paid → add newAmount to feesPaid
    await db.coachingStudent.update({
      where: { id: studentId },
      data: { feesPaid: { increment: newAmount } },
    })
  } else if (wasPaid && !isPaid) {
    // was paid, now no longer → subtract prevAmount
    await db.coachingStudent.update({
      where: { id: studentId },
      data: { feesPaid: { decrement: prevAmount } },
    })
  } else if (wasPaid && isPaid && newAmount !== prevAmount) {
    // still paid but amount changed → adjust the delta
    const delta = newAmount - prevAmount
    await db.coachingStudent.update({
      where: { id: studentId },
      data: { feesPaid: { increment: delta } },
    })
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_fee_updated",
    properties: {
      feeId: id,
      studentId,
      prevStatus,
      newStatus,
      prevAmount,
      newAmount,
    },
  })
  return json({ fee })
}

// ─── DELETE /api/v1/coaching/fees/[id] ─────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }

  const existing = await db.coachingFeeRecord.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Fee record not found", 404)

  await db.coachingFeeRecord.delete({ where: { id } })

  // If the deleted record was paid, decrement student.feesPaid
  if (existing.status === "paid") {
    await db.coachingStudent.update({
      where: { id: existing.studentId },
      data: { feesPaid: { decrement: existing.amount } },
    })
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "coaching_fee_deleted",
    properties: { feeId: id, studentId: existing.studentId, amount: existing.amount, status: existing.status },
  })
  return json({ success: true })
}
