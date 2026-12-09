import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/travel/bookings ────────────────────────────────────────────
// List bookings with filters: status, paymentStatus, destination, search, upcoming
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const paymentStatus = req.nextUrl.searchParams.get("paymentStatus")
  const destination = req.nextUrl.searchParams.get("destination")
  const search = req.nextUrl.searchParams.get("search")
  const upcoming = req.nextUrl.searchParams.get("upcoming")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (paymentStatus) where.paymentStatus = paymentStatus
  if (destination) where.destination = { contains: destination }
  if (upcoming === "true") {
    where.travelDate = { gte: new Date() }
    if (!status) where.status = { not: "cancelled" }
  }
  if (search) {
    where.OR = [
      { customerName: { contains: search } },
      { customerPhone: { contains: search } },
      { customerEmail: { contains: search } },
      { bookingRef: { contains: search } },
      { packageName: { contains: search } },
      { destination: { contains: search } },
    ]
  }

  const [bookings, total, byStatus, byPayment] = await Promise.all([
    db.travelBooking.findMany({
      where,
      orderBy: [{ travelDate: "asc" }, { createdAt: "desc" }],
      take: 200,
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true, passportNumber: true } },
        itinerary: { select: { id: true, title: true, duration: true, pricePerPerson: true, priceChild: true } },
      },
    }),
    db.travelBooking.count({ where }),
    db.travelBooking.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.travelBooking.groupBy({
      by: ["paymentStatus"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    bookings,
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    paymentCounts: byPayment.reduce((acc, p) => ({ ...acc, [p.paymentStatus]: p._count }), {}),
  })
}

// ─── POST /api/v1/travel/bookings ─────────────────────────────────────────────
const bookingSchema = z.object({
  customerId: z.string().optional(),
  itineraryId: z.string().optional(),
  customerName: z.string().min(1, "Customer name is required"),
  customerPhone: z.string().min(1, "Customer phone is required"),
  customerEmail: z.string().optional(),
  packageName: z.string().min(1, "Package name is required"),
  destination: z.string().min(1, "Destination is required"),
  travelDate: z.string().min(1, "Travel date is required"),
  returnDate: z.string().optional(),
  numAdults: z.number().int().min(1, "At least 1 adult required").default(1),
  numChildren: z.number().int().min(0).default(0),
  totalAmount: z.number().min(0, "Total amount must be >= 0"),
  paidAmount: z.number().min(0).optional(),
  status: z.string().optional(),
  paymentStatus: z.string().optional(),
  notes: z.string().optional(),
  conversationId: z.string().optional(),
  documents: z.string().optional(),        // JSON: ["passport","visa","tickets"]
})

// Generate a unique booking reference: TRV-YYYYMMDD-XXXX
function generateBookingRef(): string {
  const now = new Date()
  const ymd =
    `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`
  const rand = Math.floor(1000 + Math.random() * 9000)
  return `TRV-${ymd}-${rand}`
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = bookingSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { travelDate, returnDate, documents, paidAmount, ...rest } = parsed.data
  const td = new Date(travelDate)
  if (isNaN(td.getTime())) {
    return errorResponse("Invalid travel date", 422)
  }

  const data: any = {
    ...rest,
    travelDate: td,
    tenantId: ctx.tenant.id,
    bookingRef: generateBookingRef(),
    paidAmount: paidAmount ?? 0,
  }
  if (returnDate) {
    const rd = new Date(returnDate)
    if (!isNaN(rd.getTime())) data.returnDate = rd
  }
  if (documents) data.documents = documents

  // If customerId provided, ensure it belongs to this tenant
  if (data.customerId) {
    const customer = await db.travelCustomer.findFirst({
      where: { id: data.customerId, tenantId: ctx.tenant.id },
    })
    if (!customer) return errorResponse("Linked customer not found", 404)
  }
  // If itineraryId provided, ensure it belongs to this tenant
  if (data.itineraryId) {
    const itinerary = await db.travelItinerary.findFirst({
      where: { id: data.itineraryId, tenantId: ctx.tenant.id },
    })
    if (!itinerary) return errorResponse("Linked itinerary not found", 404)
  }

  // Determine payment status if not explicitly provided
  if (!data.paymentStatus) {
    if (data.paidAmount >= data.totalAmount) data.paymentStatus = "paid"
    else if (data.paidAmount > 0) data.paymentStatus = "partial"
    else data.paymentStatus = "pending"
  }

  const booking = await db.travelBooking.create({
    data,
    include: {
      customer: { select: { id: true, name: true, phone: true, email: true, passportNumber: true } },
      itinerary: { select: { id: true, title: true, duration: true, pricePerPerson: true, priceChild: true } },
    },
  })

  // Update customer stats if linked
  if (booking.customerId) {
    await db.travelCustomer.update({
      where: { id: booking.customerId },
      data: {
        totalBookings: { increment: 1 },
        lifetimeValue: { increment: booking.totalAmount },
      },
    })
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "travel_booking_created",
    properties: {
      bookingId: booking.id,
      bookingRef: booking.bookingRef,
      customerName: booking.customerName,
      destination: booking.destination,
      packageName: booking.packageName,
      totalAmount: booking.totalAmount,
    },
  })

  return json({ booking }, 201)
}
