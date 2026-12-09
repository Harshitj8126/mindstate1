import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createPaymentPlan, generateDemandLetter, recordPayment } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/crm/bookings/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const booking = await db.crmBooking.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      project: true, unit: true,
      paymentPlans: { include: { scheduleItems: { orderBy: { sequence: "asc" } } } },
      demandLetters: { orderBy: { createdAt: "desc" } },
    },
  })
  if (!booking) return errorResponse("Booking not found", 404)
  return json({ booking })
}

// POST /api/v1/crm/bookings/[id]?action=payment-plan|demand-letter|record-payment
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "payment-plan"
  const body = await req.json().catch(() => ({}))

  if (action === "payment-plan") {
    const schema = z.object({
      planType: z.string(), name: z.string(),
      schedule: z.array(z.object({
        description: z.string(), milestone: z.string().optional(),
        dueDate: z.string().optional(), percentage: z.number().optional(),
        amount: z.number(),
      })),
    })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await createPaymentPlan(ctx.tenant.id, id, parsed.data)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ paymentPlan: result.data }, 201)
  }

  if (action === "demand-letter") {
    const schema = z.object({ scheduleItemId: z.string() })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await generateDemandLetter(ctx.tenant.id, id, parsed.data.scheduleItemId)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ demandLetter: result.data }, 201)
  }

  if (action === "record-payment") {
    const schema = z.object({
      scheduleItemId: z.string().optional(),
      amount: z.number().min(1),
      paymentMode: z.string().optional(), referenceNumber: z.string().optional(),
      paidDate: z.string().optional(),
    })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await recordPayment(ctx.tenant.id, id, parsed.data)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ payment: result.data })
  }

  return errorResponse("Unknown action. Use ?action=payment-plan|demand-letter|record-payment", 400)
}
