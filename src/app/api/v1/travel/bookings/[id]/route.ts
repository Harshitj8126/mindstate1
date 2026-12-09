import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/travel/bookings/[id] ──────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const booking = await db.travelBooking.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      customer: {
        select: {
          id: true, name: true, phone: true, email: true, passportNumber: true,
          passportExpiry: true, dietaryPrefs: true, specialNeeds: true, address: true,
        },
      },
      itinerary: {
        select: {
          id: true, title: true, destination: true, duration: true, description: true,
          inclusions: true, exclusions: true, pricePerPerson: true, priceChild: true,
          maxGroupSize: true, imageUrl: true,
        },
      },
    },
  })

  if (!booking) return errorResponse("Booking not found", 404)

  return json({ booking })
}

// ─── PATCH /api/v1/travel/bookings/[id] ──────────────────────────────────────
const updateSchema = z.object({
  customerId: z.string().nullable().optional(),
  itineraryId: z.string().nullable().optional(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerEmail: z.string().optional().nullable(),
  packageName: z.string().optional(),
  destination: z.string().optional(),
  travelDate: z.string().optional(),
  returnDate: z.string().nullable().optional(),
  numAdults: z.number().int().min(1).optional(),
  numChildren: z.number().int().min(0).optional(),
  totalAmount: z.number().min(0).optional(),
  paidAmount: z.number().min(0).optional(),
  status: z.string().optional(),
  paymentStatus: z.string().optional(),
  notes: z.string().optional().nullable(),
  documents: z.string().optional(),
})

const ALLOWED_STATUSES = new Set(["pending", "confirmed", "in-progress", "completed", "cancelled"])
const ALLOWED_PAYMENT = new Set(["pending", "partial", "paid", "refunded"])

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.travelBooking.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { customer: { select: { id: true } } },
  })
  if (!existing) return errorResponse("Booking not found", 404)

  if (parsed.data.status && !ALLOWED_STATUSES.has(parsed.data.status)) {
    return errorResponse("Invalid status value", 422)
  }
  if (parsed.data.paymentStatus && !ALLOWED_PAYMENT.has(parsed.data.paymentStatus)) {
    return errorResponse("Invalid paymentStatus value", 422)
  }

  const { travelDate, returnDate, documents, ...rest } = parsed.data
  const data: any = { ...rest }
  if (travelDate !== undefined) {
    if (travelDate === "") {
      return errorResponse("Travel date cannot be empty", 422)
    }
    const d = new Date(travelDate)
    if (isNaN(d.getTime())) return errorResponse("Invalid travel date", 422)
    data.travelDate = d
  }
  if (returnDate !== undefined) {
    if (returnDate === null || returnDate === "") {
      data.returnDate = null
    } else {
      const d = new Date(returnDate)
      if (!isNaN(d.getTime())) data.returnDate = d
    }
  }
  if (documents !== undefined) data.documents = documents

  // Validate linked customer/itinerary belong to tenant (or null out)
  if (data.customerId !== undefined) {
    if (data.customerId === null) {
      data.customerId = null
    } else {
      const c = await db.travelCustomer.findFirst({
        where: { id: data.customerId, tenantId: ctx.tenant.id },
      })
      if (!c) return errorResponse("Linked customer not found", 404)
    }
  }
  if (data.itineraryId !== undefined) {
    if (data.itineraryId === null) {
      data.itineraryId = null
    } else {
      const it = await db.travelItinerary.findFirst({
        where: { id: data.itineraryId, tenantId: ctx.tenant.id },
      })
      if (!it) return errorResponse("Linked itinerary not found", 404)
    }
  }

  const booking = await db.travelBooking.update({ where: { id }, data })

  // Update customer stats if customerId changed or totalAmount changed
  const oldCustomer = existing.customer?.id
  const newCustomer = data.customerId === undefined ? oldCustomer : data.customerId
  if (data.totalAmount !== undefined && oldCustomer && oldCustomer === newCustomer) {
    const delta = data.totalAmount - existing.totalAmount
    if (delta !== 0) {
      await db.travelCustomer.update({
        where: { id: oldCustomer },
        data: { lifetimeValue: { increment: delta } },
      })
    }
  }
  if (oldCustomer !== newCustomer) {
    if (oldCustomer) {
      await db.travelCustomer.update({
        where: { id: oldCustomer },
        data: {
          totalBookings: { decrement: 1 },
          lifetimeValue: { decrement: existing.totalAmount },
        },
      })
    }
    if (newCustomer) {
      await db.travelCustomer.update({
        where: { id: newCustomer },
        data: {
          totalBookings: { increment: 1 },
          lifetimeValue: { increment: booking.totalAmount },
        },
      })
    }
  }

  return json({ booking })
}

// ─── DELETE /api/v1/travel/bookings/[id] ──────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const existing = await db.travelBooking.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { customer: { select: { id: true } } },
  })
  if (!existing) return errorResponse("Booking not found", 404)

  // Decrement customer stats before deleting
  if (existing.customer?.id) {
    await db.travelCustomer.update({
      where: { id: existing.customer.id },
      data: {
        totalBookings: { decrement: 1 },
        lifetimeValue: { decrement: existing.totalAmount },
      },
    })
  }

  await db.travelBooking.delete({ where: { id } })
  return json({ success: true })
}
