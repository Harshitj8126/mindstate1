import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const updateSchema = z.object({
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  partySize: z.number().int().min(1).optional(),
  tableNumber: z.string().optional(),
  scheduledAt: z.string().optional(),
  duration: z.number().int().min(15).optional(),
  status: z
    .enum(["pending", "confirmed", "seated", "completed", "cancelled", "no-show", "waitlist"])
    .optional(),
  notes: z.string().optional(),
  source: z.string().optional(),
})

// GET /api/v1/restaurant/reservations/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const reservation = await db.restReservation.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!reservation) return errorResponse("Reservation not found", 404)

  let meta: any = null
  try {
    meta = JSON.parse(reservation.notes || "{}")._meta || null
  } catch {
    meta = null
  }
  return json({
    reservation,
    noShowRiskScore: meta?.noShowRiskScore ?? null,
    requiresDeposit: meta?.requiresDeposit ?? false,
    riskFactors: meta?.noShowRiskFactors ?? null,
  })
}

// PATCH /api/v1/restaurant/reservations/[id] — manual edits (low-level)
// Status transitions go through the dedicated endpoints (/confirm, /cancel,
// /seat, /no-show, /complete) which enforce the state machine + side-effects.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.restReservation.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Reservation not found", 404)

  const { scheduledAt, ...rest } = parsed.data
  const updateData: any = { ...rest }
  if (scheduledAt) {
    const scheduled = new Date(scheduledAt)
    if (isNaN(scheduled.getTime())) return errorResponse("Invalid scheduledAt date", 422)
    updateData.scheduledAt = scheduled
  }

  const reservation = await db.restReservation.update({ where: { id }, data: updateData })
  return json({ reservation })
}

// DELETE /api/v1/restaurant/reservations/[id] — hard delete (admin only)
// Soft-cancel is preferred via POST /api/v1/restaurant/reservations/[id]/cancel.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const existing = await db.restReservation.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Reservation not found", 404)

  // Release any table held by this reservation
  if (existing.tableNumber) {
    const table = await db.restTable.findFirst({
      where: { tenantId: ctx.tenant.id, tableNumber: existing.tableNumber },
      select: { id: true, heldByReservation: true },
    })
    if (table && table.heldByReservation === existing.id) {
      await db.restTable.update({
        where: { id: table.id },
        data: { status: "open", heldUntil: null, heldByReservation: null },
      })
    }
  }

  await db.restReservation.delete({ where: { id } })
  return json({ success: true })
}
