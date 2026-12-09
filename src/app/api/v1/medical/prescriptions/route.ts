import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/medical/prescriptions ───────────────────────────────────────
// List prescriptions with filters: status, search, schedule (has Schedule H/H1/X drugs)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const search = req.nextUrl.searchParams.get("search")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (search) {
    where.OR = [
      { patientName: { contains: search } },
      { patientPhone: { contains: search } },
      { doctorName: { contains: search } },
      { diagnosis: { contains: search } },
    ]
  }

  const [prescriptions, total, byStatus] = await Promise.all([
    db.medPrescription.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.medPrescription.count({ where }),
    db.medPrescription.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    prescriptions,
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
  })
}

// ─── POST /api/v1/medical/prescriptions ──────────────────────────────────────
const prescriptionSchema = z.object({
  patientName: z.string().min(1, "Patient name is required"),
  patientPhone: z.string().min(1, "Patient phone is required"),
  patientAge: z.number().int().min(0).max(150).optional(),
  patientGender: z.enum(["male", "female", "other"]).optional(),
  doctorName: z.string().optional(),
  doctorRegNumber: z.string().optional(),
  diagnosis: z.string().optional(),
  medications: z.string().min(1, "Medications JSON is required"),
  scheduleDrugs: z.string().optional(),
  imageId: z.string().optional(),
  notes: z.string().optional(),
  conversationId: z.string().optional(),
  status: z.enum(["pending", "verified", "dispensed", "rejected"]).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = prescriptionSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Validate medications is parseable JSON
  try {
    const arr = JSON.parse(parsed.data.medications)
    if (!Array.isArray(arr)) throw new Error()
  } catch {
    return errorResponse("medications must be a JSON array string", 422)
  }

  const prescription = await db.medPrescription.create({
    data: {
      ...parsed.data,
      status: parsed.data.status || "pending",
      tenantId: ctx.tenant.id,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_prescription_created",
    properties: { prescriptionId: prescription.id, patientName: prescription.patientName },
  })

  return json({ prescription }, 201)
}
