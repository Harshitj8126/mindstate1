import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/surveys?bookingId=... — list surveys
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const bookingId = req.nextUrl.searchParams.get("bookingId")
  const type = req.nextUrl.searchParams.get("type")
  const where: any = { tenantId: ctx.tenant.id }
  if (bookingId) where.bookingId = bookingId
  if (type) where.type = type

  const surveys = await db.crmSurvey.findMany({
    where,
    orderBy: { submittedAt: "desc" },
  })
  return json({ surveys, count: surveys.length })
}

const surveySchema = z.object({
  bookingId: z.string().optional(),
  type: z.string().optional(),
  rating: z.number().int().min(1).max(5),
  q1: z.number().int().min(1).max(5).optional(),
  q2: z.number().int().min(1).max(5).optional(),
  q3: z.number().int().min(1).max(5).optional(),
  q4: z.number().int().min(1).max(5).optional(),
  q5: z.number().int().min(1).max(5).optional(),
  comments: z.string().optional(),
})

// POST /api/v1/crm/surveys — create CSAT survey
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = surveySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // If bookingId provided, verify it belongs to tenant
  if (parsed.data.bookingId) {
    const booking = await db.crmBooking.findFirst({ where: { id: parsed.data.bookingId, tenantId: ctx.tenant.id } })
    if (!booking) return errorResponse("Booking not found", 404)
  }

  const survey = await db.crmSurvey.create({
    data: {
      tenantId: ctx.tenant.id,
      bookingId: parsed.data.bookingId,
      type: parsed.data.type || "csat",
      rating: parsed.data.rating,
      q1: parsed.data.q1,
      q2: parsed.data.q2,
      q3: parsed.data.q3,
      q4: parsed.data.q4,
      q5: parsed.data.q5,
      comments: parsed.data.comments,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmSurvey", survey.id, undefined, survey, ctx.user.id)
  return json({ survey }, 201)
}
