import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// PATCH /api/v1/services/jobs/[id] — update a service job (status, assignment, etc.)
// DELETE /api/v1/services/jobs/[id] — delete a service job

export const runtime = "nodejs"

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await req.json()
    const update: any = {}

    if (body.status) {
      update.status = body.status
      if (body.status === "assigned") update.assignedAt = new Date()
      if (body.status === "in_progress") update.startedAt = new Date()
      if (body.status === "completed") { update.completedAt = new Date(); update.actualCost = body.actualCost || 0 }
      if (body.status === "cancelled") update.cancelledAt = new Date()
    }
    if (body.assignedTechnician !== undefined) update.assignedTechnician = body.assignedTechnician
    if (body.technicianPhone !== undefined) update.technicianPhone = body.technicianPhone
    if (body.actualCost !== undefined) update.actualCost = body.actualCost
    if (body.paymentStatus !== undefined) update.paymentStatus = body.paymentStatus
    if (body.paymentMethod !== undefined) update.paymentMethod = body.paymentMethod
    if (body.notes !== undefined) update.notes = body.notes
    if (body.customerRating !== undefined) update.customerRating = body.customerRating
    if (body.customerFeedback !== undefined) update.customerFeedback = body.customerFeedback

    const job = await db.serviceJob.update({
      where: { id: params.id },
      data: update,
    })
    return NextResponse.json({ ok: true, job })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    await db.serviceJob.delete({ where: { id: params.id } })
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
