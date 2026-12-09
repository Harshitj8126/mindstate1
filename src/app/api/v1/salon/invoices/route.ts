import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createInvoiceFromAppointment, createWalkInInvoice, type WalkInInvoiceItem, type RetailProductLine } from "@/lib/salon-billing"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/salon/invoices?from=...&to=...&customerId=...&paymentStatus=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")
  const customerId = req.nextUrl.searchParams.get("customerId")
  const paymentStatus = req.nextUrl.searchParams.get("paymentStatus")
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || "50"), 200)

  const where: any = { tenantId: ctx.tenant.id }
  if (customerId) where.customerId = customerId
  if (paymentStatus) where.paymentStatus = paymentStatus
  if (from || to) {
    where.invoiceDate = {}
    if (from) where.invoiceDate.gte = new Date(from)
    if (to) where.invoiceDate.lte = new Date(to)
  }

  const invoices = await db.salonInvoice.findMany({
    where,
    orderBy: { invoiceDate: "desc" },
    take: limit,
    include: { items: true },
  })
  return json({ invoices, count: invoices.length })
}

const itemSchema = z.object({
  type: z.enum(["service", "product"]),
  referenceId: z.string(),
  quantity: z.number().min(1).default(1),
  discountPct: z.number().min(0).max(100).optional(),
  stylistId: z.string().optional(),
})

const createFromApptSchema = z.object({
  appointmentId: z.string(),
  retailProducts: z.array(z.object({
    productId: z.string(),
    quantity: z.number().min(1),
    discountPct: z.number().min(0).max(100).optional(),
  })).optional(),
  customerGstin: z.string().optional(),
})

const createWalkInSchema = z.object({
  customerName: z.string().min(1),
  customerPhone: z.string().optional(),
  customerGstin: z.string().optional(),
  items: z.array(itemSchema).min(1),
})

// POST /api/v1/salon/invoices — create from appointment OR walk-in
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))

  if (body.appointmentId) {
    // From appointment
    const parsed = createFromApptSchema.safeParse(body)
    if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
    const result = await createInvoiceFromAppointment(parsed.data.appointmentId, ctx.user.id, {
      retailProducts: parsed.data.retailProducts as RetailProductLine[] | undefined,
      customerGstin: parsed.data.customerGstin,
    })
    if (!result.success) return errorResponse(result.error, 400)
    return json({ invoice: result.data }, 201)
  }

  // Walk-in invoice
  const parsed = createWalkInSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)
  const result = await createWalkInInvoice(
    ctx.tenant.id,
    parsed.data.items as WalkInInvoiceItem[],
    parsed.data.customerName,
    parsed.data.customerPhone,
    parsed.data.customerGstin,
    ctx.user.id,
  )
  if (!result.success) return errorResponse(result.error, 400)
  return json({ invoice: result.data }, 201)
}
