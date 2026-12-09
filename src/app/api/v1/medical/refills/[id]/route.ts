import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  patientName: z.string().optional(),
  patientPhone: z.string().optional(),
  drugName: z.string().optional(),
  dosage: z.string().nullable().optional(),
  refillDate: z.string().nullable().optional(),
  status: z.enum(["pending", "sent", "completed", "cancelled"]).optional(),
  reminderType: z.enum(["whatsapp", "sms", "call"]).optional(),
  notes: z.string().nullable().optional(),
  prescriptionId: z.string().nullable().optional(),
})

// ─── GET /api/v1/medical/refills/[id] ───────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const refill = await db.medRefill.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!refill) return errorResponse("Refill not found", 404)

  return json({ refill })
}

// ─── PATCH /api/v1/medical/refills/[id] ──────────────────────────────────────
// Update refill status (pending → sent → completed → cancelled) or other fields
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.medRefill.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Refill not found", 404)

  const { refillDate, prescriptionId, ...rest } = parsed.data
  const updateData: any = { ...rest }

  // Handle refillDate: clear if null/empty, convert string to Date
  if (refillDate === null || refillDate === "") {
    updateData.refillDate = null
  } else if (refillDate) {
    const dt = new Date(refillDate)
    if (!isNaN(dt.getTime())) updateData.refillDate = dt
  }

  // Handle prescriptionId: clear if null/empty
  if (prescriptionId === null || prescriptionId === "") {
    updateData.prescriptionId = null
  } else if (prescriptionId) {
    updateData.prescriptionId = prescriptionId
  }

  const refill = await db.medRefill.update({ where: { id }, data: updateData })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_refill_updated",
    properties: {
      refillId: refill.id,
      status: refill.status,
      patientName: refill.patientName,
      drugName: refill.drugName,
    },
  })

  return json({ refill })
}

// ─── DELETE /api/v1/medical/refills/[id] ────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const existing = await db.medRefill.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Refill not found", 404)

  await db.medRefill.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_refill_deleted",
    properties: { refillId: id, patientName: existing.patientName, drugName: existing.drugName },
  })

  return json({ success: true })
}
