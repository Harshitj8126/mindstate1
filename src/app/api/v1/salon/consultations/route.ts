import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/consultations?customerId=...&status=pending|submitted|reviewed
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const customerId = req.nextUrl.searchParams.get("customerId")
  const status = req.nextUrl.searchParams.get("status")
  const where: any = { tenantId: ctx.tenant.id }
  if (customerId) where.customerId = customerId
  if (status) where.status = status

  const forms = await db.salonConsultationForm.findMany({
    where,
    include: { customer: { select: { name: true, phone: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  return json({ consultations: forms, count: forms.length })
}

const submitSchema = z.object({
  customerId: z.string(),
  appointmentId: z.string().optional(),
  formType: z.enum(["colour_patch_test", "skin_sensitivity", "bridal", "general"]).default("general"),
  hairHistory: z.string().optional(),
  allergies: z.string().optional(),
  desiredOutcome: z.string().optional(),
})

// POST /api/v1/salon/consultations — submit a consultation form
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = submitSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const form = await db.salonConsultationForm.create({
    data: {
      tenantId: ctx.tenant.id,
      customerId: parsed.data.customerId,
      appointmentId: parsed.data.appointmentId,
      formType: parsed.data.formType,
      hairHistory: parsed.data.hairHistory,
      allergies: parsed.data.allergies,
      desiredOutcome: parsed.data.desiredOutcome,
      status: "submitted",
      submittedAt: new Date(),
    },
  })
  return json({ consultation: form }, 201)
}
