import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/medical/refills ─────────────────────────────────────────────
// List upcoming refill reminders (refillDate >= today, status pending or sent)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const upcoming = req.nextUrl.searchParams.get("upcoming")
  const search = req.nextUrl.searchParams.get("search")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) {
    where.status = status
  } else if (upcoming === "true") {
    // Default upcoming filter: refillDate >= today, status pending or sent
    where.refillDate = { gte: new Date() }
    where.status = { in: ["pending", "sent"] }
  }
  if (search) {
    where.OR = [
      { patientName: { contains: search } },
      { patientPhone: { contains: search } },
      { drugName: { contains: search } },
    ]
  }

  const [refills, total, byStatus, byReminderType] = await Promise.all([
    db.medRefill.findMany({
      where,
      orderBy: { refillDate: "asc" },
      take: 100,
    }),
    db.medRefill.count({ where }),
    db.medRefill.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.medRefill.groupBy({
      by: ["reminderType"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    refills,
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    reminderTypeCounts: byReminderType.reduce((acc, r) => ({ ...acc, [r.reminderType]: r._count }), {}),
  })
}

// ─── POST /api/v1/medical/refills ─────────────────────────────────────────────
const refillSchema = z.object({
  patientName: z.string().min(1, "Patient name is required"),
  patientPhone: z.string().min(1, "Patient phone is required"),
  drugName: z.string().min(1, "Drug name is required"),
  dosage: z.string().optional(),
  refillDate: z.string().min(1, "Refill date is required"),
  reminderType: z.enum(["whatsapp", "sms", "call"]).optional(),
  notes: z.string().optional(),
  prescriptionId: z.string().optional(),
  status: z.enum(["pending", "sent", "completed", "cancelled"]).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = refillSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { refillDate, ...rest } = parsed.data
  const refill = new Date(refillDate)
  if (isNaN(refill.getTime())) {
    return errorResponse("Invalid refillDate", 422)
  }

  const refillRecord = await db.medRefill.create({
    data: {
      ...rest,
      refillDate: refill,
      tenantId: ctx.tenant.id,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_refill_created",
    properties: {
      refillId: refillRecord.id,
      patientName: refillRecord.patientName,
      drugName: refillRecord.drugName,
    },
  })

  return json({ refill: refillRecord }, 201)
}
