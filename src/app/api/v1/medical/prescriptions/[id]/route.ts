import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  patientName: z.string().optional(),
  patientPhone: z.string().optional(),
  patientAge: z.number().int().min(0).max(150).optional(),
  patientGender: z.enum(["male", "female", "other"]).optional(),
  doctorName: z.string().optional(),
  doctorRegNumber: z.string().optional(),
  diagnosis: z.string().optional(),
  medications: z.string().optional(),
  scheduleDrugs: z.string().optional(),
  imageId: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(["pending", "verified", "dispensed", "rejected"]).optional(),
})

// ─── GET /api/v1/medical/prescriptions/[id] ───────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const prescription = await db.medPrescription.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!prescription) return errorResponse("Prescription not found", 404)

  // Parse medications JSON for the client
  let meds: any[] = []
  try {
    const parsed = JSON.parse(prescription.medications as string)
    meds = Array.isArray(parsed) ? parsed : []
  } catch {
    meds = []
  }
  let scheduleDrugs: any[] = []
  if (prescription.scheduleDrugs) {
    try {
      const parsed = JSON.parse(prescription.scheduleDrugs as string)
      scheduleDrugs = Array.isArray(parsed) ? parsed : []
    } catch {
      scheduleDrugs = []
    }
  }

  return json({
    prescription: {
      ...prescription,
      medicationsParsed: meds,
      scheduleDrugsParsed: scheduleDrugs,
    },
  })
}

// ─── PATCH /api/v1/medical/prescriptions/[id] ────────────────────────────────
// Update prescription status: pending → verified → dispensed → rejected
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

  const existing = await db.medPrescription.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Prescription not found", 404)

  const updateData: any = { ...parsed.data }

  // When status transitions to verified, set verifiedBy + verifiedAt
  if (parsed.data.status === "verified" && !existing.verifiedAt) {
    updateData.verifiedBy = ctx.user.id
    updateData.verifiedAt = new Date()
  }
  // When status is set back to pending (e.g. correction), clear verification
  if (parsed.data.status === "pending" && existing.verifiedAt) {
    updateData.verifiedBy = null
    updateData.verifiedAt = null
  }

  const prescription = await db.medPrescription.update({ where: { id }, data: updateData })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_prescription_updated",
    properties: {
      prescriptionId: prescription.id,
      status: prescription.status,
      patientName: prescription.patientName,
    },
  })

  return json({ prescription })
}

// ─── DELETE /api/v1/medical/prescriptions/[id] ───────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const existing = await db.medPrescription.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Prescription not found", 404)

  await db.medPrescription.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_prescription_deleted",
    properties: { prescriptionId: id, patientName: existing.patientName },
  })

  return json({ success: true })
}
