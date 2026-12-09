import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createBooking } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/crm/bookings?status=token_pending
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const status = req.nextUrl.searchParams.get("status")
  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status

  const bookings = await db.crmBooking.findMany({
    where,
    include: {
      project: { select: { name: true, reraNumber: true } },
      unit: { select: { unitNumber: true, configuration: true, carpetArea: true } },
      _count: { select: { paymentPlans: true, demandLetters: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  })
  return json({ bookings, count: bookings.length })
}

const bookingSchema = z.object({
  leadId: z.string().optional(), projectId: z.string().optional(),
  unitId: z.string().optional(),
  customerName: z.string().min(1), customerPhone: z.string().min(6),
  customerEmail: z.string().email().optional(), customerGstin: z.string().optional(),
  customerAddress: z.string().optional(),
  agreementValue: z.number().min(1), tokenAmount: z.number().optional(),
  brokerId: z.string().optional(), notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = bookingSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await createBooking(ctx.tenant.id, { ...parsed.data, createdBy: ctx.user.id })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ booking: result.data }, 201)
}
