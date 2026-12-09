import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/feedback?customerId=...&rating=5
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const customerId = req.nextUrl.searchParams.get("customerId")
  const minRating = req.nextUrl.searchParams.get("rating")
  const where: any = { tenantId: ctx.tenant.id }
  if (customerId) where.customerId = customerId
  if (minRating) where.rating = { gte: Number(minRating) }

  const feedback = await db.salonFeedback.findMany({
    where,
    include: { customer: { select: { name: true, phone: true } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  return json({ feedback, count: feedback.length })
}

const submitSchema = z.object({
  customerId: z.string(),
  appointmentId: z.string().optional(),
  rating: z.number().int().min(1).max(5),
  reviewText: z.string().optional(),
  serviceQuality: z.number().int().min(1).max(5).optional(),
  stylistRating: z.number().int().min(1).max(5).optional(),
  cleanliness: z.number().int().min(1).max(5).optional(),
  valueForMoney: z.number().int().min(1).max(5).optional(),
  wouldRecommend: z.boolean().optional(),
  isPublic: z.boolean().default(false),
})

// POST /api/v1/salon/feedback — submit feedback
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = submitSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const feedback = await db.salonFeedback.create({
    data: {
      tenantId: ctx.tenant.id,
      customerId: parsed.data.customerId,
      appointmentId: parsed.data.appointmentId,
      rating: parsed.data.rating,
      reviewText: parsed.data.reviewText,
      serviceQuality: parsed.data.serviceQuality,
      stylistRating: parsed.data.stylistRating,
      cleanliness: parsed.data.cleanliness,
      valueForMoney: parsed.data.valueForMoney,
      wouldRecommend: parsed.data.wouldRecommend,
      isPublic: parsed.data.isPublic,
    },
  })
  // Update appointment feedback flags if appointmentId provided
  if (parsed.data.appointmentId) {
    await db.salonAppointment.update({
      where: { id: parsed.data.appointmentId },
      data: { feedbackRequested: true, feedbackRating: parsed.data.rating, feedbackText: parsed.data.reviewText },
    }).catch(() => {})
  }
  return json({ feedback }, 201)
}
