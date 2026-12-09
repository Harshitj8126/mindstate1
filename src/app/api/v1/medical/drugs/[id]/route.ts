import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().optional(),
  genericName: z.string().optional(),
  manufacturer: z.string().optional(),
  category: z.string().optional(),
  form: z.enum(["tablet", "capsule", "syrup", "injection", "cream", "drops", "powder"]).optional(),
  strength: z.string().optional(),
  packSize: z.string().optional(),
  price: z.number().min(0).optional(),
  stockQuantity: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  schedule: z.enum(["OTC", "H", "H1", "X"]).optional(),
  requiresPrescription: z.boolean().optional(),
  isAvailable: z.boolean().optional(),
  expiryDate: z.string().nullable().optional(),
  batchNumber: z.string().optional(),
  storageCondition: z.string().optional(),
  sideEffects: z.string().optional(),
  contraindications: z.string().optional(),
})

// ─── PATCH /api/v1/medical/drugs/[id] ─────────────────────────────────────────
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

  const existing = await db.medDrug.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Drug not found", 404)

  const { expiryDate, ...rest } = parsed.data
  const updateData: any = { ...rest }

  // Schedule H/H1/X auto-set requiresPrescription=true (unless explicitly overridden)
  if (parsed.data.schedule && parsed.data.requiresPrescription === undefined) {
    const sched = parsed.data.schedule
    updateData.requiresPrescription = sched === "H" || sched === "H1" || sched === "X"
  }

  // Handle expiryDate: clear if null/empty, convert string to Date
  if (expiryDate === null || expiryDate === "") {
    updateData.expiryDate = null
  } else if (expiryDate) {
    const dt = new Date(expiryDate)
    if (!isNaN(dt.getTime())) updateData.expiryDate = dt
  }

  const drug = await db.medDrug.update({ where: { id }, data: updateData })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_drug_updated",
    properties: { drugId: drug.id, name: drug.name },
  })

  return json({ drug })
}

// ─── DELETE /api/v1/medical/drugs/[id] ───────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const existing = await db.medDrug.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Drug not found", 404)

  await db.medDrug.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_drug_deleted",
    properties: { drugId: id, name: existing.name },
  })

  return json({ success: true })
}
