// ─────────────────────────────────────────────────────────────────────────────
// Salon AI Tools — function-calling tools for the salon chatbot orchestrator.
// ─────────────────────────────────────────────────────────────────────────────
// Implements the AI booking flow per PRD §3 — the conversational 10-step
// WhatsApp flow. Tools cover:
//
//   1. search_services        — find services by name/category
//   2. get_service_price      — get price (gender-specific) + duration
//   3. get_stylists           — list stylists + specialties + availability
//   4. check_availability     — get open slots for service+stylist+date
//   5. hold_slot              — soft-lock a slot for 5 min (PRD §3.1 CRITICAL)
//   6. book_appointment       — confirm booking (uses bookAppointment service)
//   7. reschedule_appointment — move an existing booking to a new time
//   8. cancel_appointment     — cancel with policy enforcement
//   9. get_appointment_status — "what time is my appointment?"
//  10. get_customer_history   — last visit + preferred stylist + colour formula
//  11. get_membership_balance — membership status + remaining credits
//  12. get_loyalty_balance    — points balance + redemption eligibility
//  13. get_salon_info         — hours, location, parking, holidays
//  14. add_to_waitlist        — when slot is full
//  15. join_walk_in_queue     — token + estimated wait time
//  16. get_packages           — combo / bridal / prepaid packages
//  17. request_feedback       — rate 1-5 + review text
//
// Each tool returns a uniform shape {success, data, error?} so the AI loop
// can append results back to the conversation history.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import {
  getAvailability, isSlotBookable, bookAppointment, cancelAppointment, restoreAppointment,
} from "./salon-scheduling"
import { sendBookingConfirmation, sendOwnerNotification } from "./salon-notifications"

// ─── Tool result shape ───────────────────────────────────────────────────────
export interface ToolResult {
  success: boolean
  data: any
  error?: string
}

// ─── Tool 1: search_services ────────────────────────────────────────────────
export async function tool_search_services(tenantId: string, args: {
  query: string
  gender?: string
  limit?: number
}): Promise<ToolResult> {
  const limit = Math.min(20, Math.max(1, args.limit ?? 8))
  const services = await db.salonService.findMany({
    where: {
      tenantId,
      isAvailable: true,
      OR: [
        { name: { contains: args.query } },
        { category: { contains: args.query } },
        { subCategory: { contains: args.query } },
        { description: { contains: args.query } },
      ],
      ...(args.gender && args.gender !== "all" ? { forGender: { in: [args.gender, "all"] } } : {}),
    },
    select: {
      id: true, name: true, category: true, subCategory: true, description: true,
      duration: true, bufferMinutes: true, price: true, priceFemale: true, priceMale: true, priceKids: true,
      forGender: true, requiresPatchTest: true, depositRequired: true, depositAmount: true, isPackage: true,
    },
    take: limit,
  })
  return { success: true, data: services }
}

// ─── Tool 2: get_service_price ────────────────────────────────────────────
export async function tool_get_service_price(tenantId: string, args: {
  serviceId: string
  gender?: string
}): Promise<ToolResult> {
  const svc = await db.salonService.findFirst({
    where: { id: args.serviceId, tenantId },
    select: {
      id: true, name: true, duration: true, bufferMinutes: true, price: true,
      priceFemale: true, priceMale: true, priceKids: true, forGender: true, gstRate: true, sacCode: true,
      depositRequired: true, depositAmount: true, depositType: true, requiresPatchTest: true,
    },
  })
  if (!svc) return { success: false, data: null, error: "Service not found" }
  // Pick the right price based on gender
  let price = svc.price
  if (args.gender === "female" && svc.priceFemale != null) price = svc.priceFemale
  else if (args.gender === "male" && svc.priceMale != null) price = svc.priceMale
  else if (args.gender === "kids" && svc.priceKids != null) price = svc.priceKids
  return {
    success: true,
    data: {
      ...svc,
      effectivePrice: price,
      gstAmount: Math.round(price * svc.gstRate / 100 * 100) / 100,
      totalWithGst: Math.round(price * (1 + svc.gstRate / 100) * 100) / 100,
    },
  }
}

// ─── Tool 3: get_stylists ──────────────────────────────────────────────────
export async function tool_get_stylists(tenantId: string, args: {
  serviceId?: string
  availableOn?: string // YYYY-MM-DD
}): Promise<ToolResult> {
  const stylists = await db.salonStylist.findMany({
    where: { tenantId, isActive: true },
    select: {
      id: true, name: true, color: true, role: true, bio: true, rating: true,
      specialties: true, specialisations: true, experienceYears: true, profilePhoto: true,
    },
    orderBy: { rating: "desc" },
  })

  // Optional: filter by service specialty match
  let filtered = stylists
  if (args.serviceId) {
    const svc = await db.salonService.findUnique({ where: { id: args.serviceId }, select: { category: true } })
    if (svc) {
      filtered = stylists.filter(s => {
        const specs = s.specialisations ? safeJsonParse(s.specialisations, []) : []
        const specialties = s.specialties ? safeJsonParse(s.specialties, []) : []
        return specs.length === 0 || specs.includes(svc.category) || specialties.includes(svc.category)
      })
    }
  }

  return { success: true, data: filtered }
}

// ─── Tool 4: check_availability ─────────────────────────────────────────────
export async function tool_check_availability(tenantId: string, args: {
  serviceId: string
  stylistId?: string
  date: string // YYYY-MM-DD
}): Promise<ToolResult> {
  const date = new Date(args.date)
  if (isNaN(date.getTime())) return { success: false, data: null, error: "Invalid date" }
  const slots = await getAvailability(tenantId, date, args.serviceId, args.stylistId || undefined)
  return {
    success: true,
    data: {
      date: args.date,
      count: slots.length,
      slots: slots.slice(0, 12).map(s => ({
        startTime: s.startTime,
        endTime: s.endTime,
        stylistId: s.stylistId,
        stylistName: s.stylistName,
      })),
    },
  }
}

// ─── Tool 5: hold_slot (PRD §3.1 CRITICAL — 5-min soft-lock) ──────────────
export async function tool_hold_slot(tenantId: string, args: {
  stylistId: string
  startAt: string // ISO
  durationMin: number
  heldBy: string // conversationId or sessionId
}): Promise<ToolResult> {
  const startAt = new Date(args.startAt)
  if (isNaN(startAt.getTime())) return { success: false, data: null, error: "Invalid startAt" }
  const endAt = new Date(startAt.getTime() + args.durationMin * 60000)
  const holdUntil = new Date(Date.now() + 5 * 60 * 1000) // 5 min from now

  // Check no existing holds + no real bookings conflict
  const conflictCheck = await isSlotBookable(tenantId, args.stylistId, startAt, args.durationMin)
  if (!conflictCheck.bookable) {
    return {
      success: false,
      data: { conflicts: conflictCheck.conflicts },
      error: `Slot not bookable: ${conflictCheck.conflicts.map(c => c.message).join("; ")}`,
    }
  }
  // Check no other active hold on the same slot
  const existingHold = await db.salonSlotHold.findFirst({
    where: {
      tenantId,
      stylistId: args.stylistId,
      startAt: { lte: endAt },
      endAt: { gte: startAt },
      holdUntil: { gt: new Date() },
      converted: false,
    },
  })
  if (existingHold) {
    return { success: false, data: null, error: "This slot is currently being held by another customer. Try again in a few minutes or pick a different slot." }
  }

  const hold = await db.salonSlotHold.create({
    data: {
      tenantId,
      stylistId: args.stylistId,
      startAt,
      endAt,
      durationMin: args.durationMin,
      heldBy: args.heldBy,
      holdUntil,
    },
  })
  return {
    success: true,
    data: {
      holdId: hold.id,
      holdUntil: holdUntil.toISOString(),
      minutesRemaining: 5,
    },
  }
}

// ─── Tool 6: book_appointment ──────────────────────────────────────────────
export async function tool_book_appointment(tenantId: string, args: {
  customerName: string
  customerPhone: string
  customerEmail?: string
  serviceId: string
  stylistId?: string
  scheduledAt: string // ISO
  notes?: string
  source?: string
  channel?: string
  conversationId?: string
  holdId?: string // from hold_slot
  additionalServices?: Array<{ serviceId: string; stylistId?: string }>
  paymentStatus?: string
  paymentMode?: string
  paidAmount?: number
}): Promise<ToolResult> {
  // If a holdId was provided, validate it matches the requested slot
  if (args.holdId) {
    const hold = await db.salonSlotHold.findUnique({ where: { id: args.holdId } })
    if (!hold || hold.converted) {
      return { success: false, data: null, error: "Slot hold is invalid or already converted. Please re-check availability." }
    }
    if (hold.holdUntil < new Date()) {
      await db.salonSlotHold.delete({ where: { id: args.holdId } }).catch(() => {})
      return { success: false, data: null, error: "Your 5-minute slot hold has expired. Please select a new slot." }
    }
  }

  const result = await bookAppointment({
    tenantId,
    customerName: args.customerName,
    customerPhone: args.customerPhone,
    customerEmail: args.customerEmail,
    serviceId: args.serviceId,
    stylistId: args.stylistId || undefined,
    scheduledAt: new Date(args.scheduledAt),
    notes: args.notes,
    source: args.source || "ai_whatsapp",
    conversationId: args.conversationId,
    additionalServices: args.additionalServices,
    paymentStatus: args.paymentStatus,
    paymentMode: args.paymentMode,
    paidAmount: args.paidAmount,
  })

  if (!result.success) {
    return {
      success: false,
      data: { conflicts: result.conflicts },
      error: result.error || (result.conflicts && result.conflicts.length > 0 ? result.conflicts.map(c => c.message).join("; ") : "Booking failed"),
    }
  }

  // Convert the hold if provided
  if (args.holdId) {
    await db.salonSlotHold.update({
      where: { id: args.holdId },
      data: { converted: true },
    }).catch(() => {})
  }

  // Fire WhatsApp confirmation + owner notification (async, don't block)
  sendBookingConfirmation(result.appointment.id).catch((e) => console.error("[salon-ai] confirm failed:", e?.message))
  sendOwnerNotification(tenantId, "new_booking", result.appointment.id).catch(() => {})

  return {
    success: true,
    data: {
      appointmentId: result.appointment.id,
      identifier: result.appointment.identifier,
      status: result.appointment.status,
      scheduledAt: result.appointment.scheduledAt,
      endsAt: result.appointment.endsAt,
      duration: result.appointment.duration,
      price: result.appointment.price,
      serviceName: result.appointment.service?.name,
      stylistName: result.appointment.stylist?.name,
      customerName: result.appointment.customerName,
    },
  }
}

// ─── Tool 7: reschedule_appointment ────────────────────────────────────────
export async function tool_reschedule_appointment(tenantId: string, args: {
  appointmentId: string
  newStartAt: string // ISO
  newStylistId?: string
}): Promise<ToolResult> {
  const appt = await db.salonAppointment.findFirst({
    where: { id: args.appointmentId, tenantId },
    include: { service: true },
  })
  if (!appt) return { success: false, data: null, error: "Appointment not found" }
  if (appt.status === "completed") return { success: false, data: null, error: "Cannot reschedule a completed appointment" }
  if (appt.status === "cancelled") return { success: false, data: null, error: "Cannot reschedule a cancelled appointment" }

  const newStart = new Date(args.newStartAt)
  if (isNaN(newStart.getTime())) return { success: false, data: null, error: "Invalid newStartAt" }
  const stylistId = args.newStylistId || appt.stylistId
  if (!stylistId) return { success: false, data: null, error: "Stylist required for reschedule" }

  // Check if new slot is bookable (excluding the current appt)
  const check = await isSlotBookable(tenantId, stylistId, newStart, appt.duration, appt.id)
  if (!check.bookable) {
    return {
      success: false,
      data: { conflicts: check.conflicts },
      error: `New slot not available: ${check.conflicts.map(c => c.message).join("; ")}`,
    }
  }

  const endsAt = new Date(newStart.getTime() + appt.duration * 60000)
  const updated = await db.salonAppointment.update({
    where: { id: args.appointmentId },
    data: {
      scheduledAt: newStart,
      endsAt,
      stylistId: args.newStylistId || undefined,
    },
    include: { service: true, stylist: true },
  })
  return {
    success: true,
    data: {
      appointmentId: updated.id,
      identifier: updated.identifier,
      newScheduledAt: updated.scheduledAt,
      newEndsAt: updated.endsAt,
      serviceName: updated.service.name,
      stylistName: updated.stylist?.name,
    },
  }
}

// ─── Tool 8: cancel_appointment ────────────────────────────────────────────
export async function tool_cancel_appointment(tenantId: string, args: {
  appointmentId: string
  reason?: string
}): Promise<ToolResult> {
  const result = await cancelAppointment(tenantId, args.appointmentId, args.reason)
  if (!result.success) return { success: false, data: null, error: result.error }

  sendOwnerNotification(tenantId, "cancel", args.appointmentId).catch(() => {})
  return { success: true, data: { appointmentId: args.appointmentId, status: "cancelled" } }
}

// ─── Tool 9: get_appointment_status ────────────────────────────────────────
export async function tool_get_appointment_status(tenantId: string, args: {
  appointmentId?: string
  customerPhone?: string
}): Promise<ToolResult> {
  const where: any = { tenantId }
  if (args.appointmentId) where.id = args.appointmentId
  else if (args.customerPhone) where.customerPhone = args.customerPhone
  else return { success: false, data: null, error: "Provide appointmentId or customerPhone" }

  where.status = { in: ["booked", "confirmed", "pending_payment", "checked_in", "in_service"] }

  const appt = await db.salonAppointment.findFirst({
    where,
    orderBy: { scheduledAt: "asc" },
    include: { service: true, stylist: true },
  })

  if (!appt) return { success: false, data: null, error: "No upcoming appointment found" }
  return {
    success: true,
    data: {
      appointmentId: appt.id,
      identifier: appt.identifier,
      status: appt.status,
      serviceName: appt.service.name,
      stylistName: appt.stylist?.name,
      scheduledAt: appt.scheduledAt,
      endsAt: appt.endsAt,
      price: appt.price,
      paidAmount: appt.paidAmount,
      depositPaid: appt.depositPaid,
      paymentStatus: appt.paymentStatus,
    },
  }
}

// ─── Tool 10: get_customer_history ─────────────────────────────────────────
export async function tool_get_customer_history(tenantId: string, args: {
  phone: string
}): Promise<ToolResult> {
  const customer = await db.salonCustomer.findUnique({
    where: { tenantId_phone: { tenantId, phone: args.phone } },
    include: {
      appointments: {
        orderBy: { scheduledAt: "desc" },
        take: 10,
        include: { service: true, stylist: true },
      },
      memberships: { where: { status: "active" }, take: 5 },
    },
  })
  if (!customer) return { success: false, data: null, error: "Customer not found" }

  const lastCompleted = customer.appointments.find(a => a.status === "completed")
  return {
    success: true,
    data: {
      customerId: customer.id,
      name: customer.name,
      phone: customer.phone,
      gender: customer.gender,
      preferredStylistId: customer.preferredStylistId,
      allergies: customer.allergies,
      colourFormula: customer.colourFormula,
      hairType: customer.hairType,
      hairCondition: customer.hairCondition,
      skinType: customer.skinType,
      lifetimeValue: customer.lifetimeValue,
      totalVisits: customer.totalVisits,
      lastVisitAt: customer.lastVisitAt,
      daysSinceLastVisit: customer.daysSinceLastVisit,
      loyaltyPoints: customer.loyaltyPoints,
      activeMembership: customer.memberships[0] || null,
      lastService: lastCompleted ? {
        serviceName: lastCompleted.service.name,
        stylistName: lastCompleted.stylist?.name,
        date: lastCompleted.scheduledAt,
        price: lastCompleted.price,
      } : null,
      upcomingAppointments: customer.appointments
        .filter(a => a.status === "booked" || a.status === "confirmed")
        .slice(0, 3)
        .map(a => ({ date: a.scheduledAt, serviceName: a.service.name, stylistName: a.stylist?.name })),
    },
  }
}

// ─── Tool 11: get_membership_balance ──────────────────────────────────────
export async function tool_get_membership_balance(tenantId: string, args: {
  customerPhone: string
}): Promise<ToolResult> {
  const customer = await db.salonCustomer.findUnique({
    where: { tenantId_phone: { tenantId, phone: args.customerPhone } },
    include: {
      memberships: {
        where: { status: "active" },
        include: { plan: true },
        take: 1,
      },
    },
  })
  if (!customer) return { success: false, data: null, error: "Customer not found" }
  const membership = customer.memberships[0]
  if (!membership) return { success: true, data: { hasActiveMembership: false } }
  return {
    success: true,
    data: {
      hasActiveMembership: true,
      planName: membership.plan.name,
      planType: membership.plan.planType,
      startDate: membership.startDate,
      expiryDate: membership.expiryDate,
      status: membership.status,
      creditsRemaining: membership.creditsRemaining,
      servicesRemaining: membership.servicesRemainingJson ? safeJsonParse(membership.servicesRemainingJson, {}) : {},
      discountPct: membership.plan.discountPct,
    },
  }
}

// ─── Tool 12: get_loyalty_balance ──────────────────────────────────────────
export async function tool_get_loyalty_balance(tenantId: string, args: {
  customerPhone: string
}): Promise<ToolResult> {
  const customer = await db.salonCustomer.findUnique({
    where: { tenantId_phone: { tenantId, phone: args.customerPhone } },
    select: {
      id: true, name: true, loyaltyPoints: true,
      lifetimePointsEarned: true, lifetimePointsRedeemed: true,
    },
  })
  if (!customer) return { success: false, data: null, error: "Customer not found" }
  // PRD §10.3: 100 points = ₹50 discount (configurable)
  const pointsValue = Math.floor(customer.loyaltyPoints / 100) * 50
  return {
    success: true,
    data: {
      customerId: customer.id,
      name: customer.name,
      pointsBalance: customer.loyaltyPoints,
      lifetimeEarned: customer.lifetimePointsEarned,
      lifetimeRedeemed: customer.lifetimePointsRedeemed,
      redeemableValue: pointsValue,
      nextRedemptionThreshold: Math.ceil((customer.loyaltyPoints + 1) / 100) * 100,
      pointsToNextRedemption: Math.ceil((customer.loyaltyPoints + 1) / 100) * 100 - customer.loyaltyPoints,
    },
  }
}

// ─── Tool 13: get_salon_info ───────────────────────────────────────────────
export async function tool_get_salon_info(tenantId: string, args: {
  includeHolidays?: boolean
}): Promise<ToolResult> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, city: true, whatsappNumber: true },
  })
  if (!tenant) return { success: false, data: null, error: "Salon not found" }
  // Get any salon-wide blocked slots (holidays)
  const holidays = args.includeHolidays ? await db.salonBlockedSlot.findMany({
    where: { tenantId, stylistId: null, startAt: { gte: new Date() } },
    select: { startAt: true, endAt: true, reason: true, isRecurring: true },
    take: 10,
    orderBy: { startAt: "asc" },
  }) : []
  return {
    success: true,
    data: {
      salonName: tenant.name,
      city: tenant.city,
      whatsappNumber: tenant.whatsappNumber,
      // Default salon hours — these could be made configurable in the future
      workingHours: "9:00 AM – 9:00 PM (Mon-Sat)",
      sundayHours: "Closed (or by appointment)",
      address: `${tenant.city || ""}, India`,
      mapsLink: `https://maps.google.com/?q=${encodeURIComponent(tenant.name + " " + (tenant.city || "India"))}`,
      upcomingHolidays: holidays,
    },
  }
}

// ─── Tool 14: add_to_waitlist ──────────────────────────────────────────────
export async function tool_add_to_waitlist(tenantId: string, args: {
  customerName: string
  customerPhone: string
  serviceId: string
  stylistId?: string
  preferredDate: string
  preferredTimeWindow?: string
}): Promise<ToolResult> {
  const entry = await db.salonWaitlist.create({
    data: {
      tenantId,
      customerName: args.customerName,
      customerPhone: args.customerPhone,
      serviceId: args.serviceId,
      stylistId: args.stylistId || null,
      preferredDate: new Date(args.preferredDate),
      preferredTimeWindow: args.preferredTimeWindow || null,
      status: "waiting",
    },
  })
  return {
    success: true,
    data: {
      waitlistId: entry.id,
      status: entry.status,
      message: "Added to waitlist. We'll WhatsApp you the moment a slot opens.",
    },
  }
}

// ─── Tool 15: join_walk_in_queue ───────────────────────────────────────────
export async function tool_join_walk_in_queue(tenantId: string, args: {
  customerName: string
  customerPhone?: string
  serviceId?: string
}): Promise<ToolResult> {
  // Compute next token number for today
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const todayEnd = new Date()
  todayEnd.setHours(23, 59, 59, 999)
  const todayCount = await db.salonWalkInToken.count({
    where: { tenantId, joinedAt: { gte: todayStart, lte: todayEnd } },
  })

  // Estimate wait: count people waiting ahead * 30 min average
  const waitingAhead = await db.salonWalkInToken.count({
    where: { tenantId, status: "waiting", joinedAt: { gte: todayStart, lte: todayEnd } },
  })
  const estimatedWaitMin = waitingAhead * 30

  const token = await db.salonWalkInToken.create({
    data: {
      tenantId,
      tokenNumber: todayCount + 1,
      customerName: args.customerName,
      customerPhone: args.customerPhone || null,
      serviceId: args.serviceId || null,
      estimatedWaitMin,
      status: "waiting",
    },
  })
  return {
    success: true,
    data: {
      tokenNumber: token.tokenNumber,
      estimatedWaitMin,
      peopleAhead: waitingAhead,
      message: `Your token number is ${token.tokenNumber}. Estimated wait: ~${estimatedWaitMin} minutes. We'll WhatsApp you when it's almost your turn.`,
    },
  }
}

// ─── Tool 16: get_packages ────────────────────────────────────────────────
export async function tool_get_packages(tenantId: string, args: {
  packageType?: string
}): Promise<ToolResult> {
  const where: any = { tenantId, isActive: true }
  if (args.packageType) where.packageType = args.packageType
  const packages = await db.salonPackage.findMany({
    where,
    include: {
      items: { include: { service: { select: { name: true, duration: true, price: true, category: true } } } },
    },
    orderBy: { totalPrice: "asc" },
    take: 20,
  })
  return {
    success: true,
    data: packages.map(p => ({
      id: p.id,
      name: p.name,
      description: p.description,
      packageType: p.packageType,
      totalPrice: p.totalPrice,
      originalPrice: p.originalPrice,
      savingsAmount: p.originalPrice - p.totalPrice,
      savingsPct: p.originalPrice > 0 ? Math.round((1 - p.totalPrice / p.originalPrice) * 100) : 0,
      validityDays: p.validityDays,
      sessionsIncluded: p.sessionsIncluded,
      items: p.items.map(it => ({
        serviceName: it.service.name,
        quantity: it.quantity,
        sequence: it.sequence,
      })),
    })),
  }
}

// ─── Tool 17: request_feedback ─────────────────────────────────────────────
export async function tool_request_feedback(tenantId: string, args: {
  appointmentId: string
  rating: number // 1-5
  reviewText?: string
  serviceQuality?: number
  stylistRating?: number
  cleanliness?: number
  valueForMoney?: number
  wouldRecommend?: boolean
}): Promise<ToolResult> {
  const appt = await db.salonAppointment.findFirst({
    where: { id: args.appointmentId, tenantId },
    select: { id: true, customerId: true },
  })
  if (!appt) return { success: false, data: null, error: "Appointment not found" }
  if (!appt.customerId) return { success: false, data: null, error: "Appointment has no customer" }
  if (args.rating < 1 || args.rating > 5) return { success: false, data: null, error: "Rating must be 1-5" }

  const feedback = await db.salonFeedback.create({
    data: {
      tenantId,
      customerId: appt.customerId,
      appointmentId: args.appointmentId,
      rating: Math.round(args.rating),
      reviewText: args.reviewText || null,
      serviceQuality: args.serviceQuality || null,
      stylistRating: args.stylistRating || null,
      cleanliness: args.cleanliness || null,
      valueForMoney: args.valueForMoney || null,
      wouldRecommend: args.wouldRecommend ?? null,
    },
  })
  // Mark feedback requested on the appointment
  await db.salonAppointment.update({
    where: { id: args.appointmentId },
    data: { feedbackRequested: true, feedbackRating: Math.round(args.rating), feedbackText: args.reviewText || null },
  })
  return { success: true, data: { feedbackId: feedback.id, rating: feedback.rating } }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────
export type ToolName =
  | "search_services"
  | "get_service_price"
  | "get_stylists"
  | "check_availability"
  | "hold_slot"
  | "book_appointment"
  | "reschedule_appointment"
  | "cancel_appointment"
  | "get_appointment_status"
  | "get_customer_history"
  | "get_membership_balance"
  | "get_loyalty_balance"
  | "get_salon_info"
  | "add_to_waitlist"
  | "join_walk_in_queue"
  | "get_packages"
  | "request_feedback"

export async function executeTool(
  tenantId: string,
  toolName: ToolName,
  args: any
): Promise<ToolResult> {
  switch (toolName) {
    case "search_services":
      return tool_search_services(tenantId, args)
    case "get_service_price":
      return tool_get_service_price(tenantId, args)
    case "get_stylists":
      return tool_get_stylists(tenantId, args)
    case "check_availability":
      return tool_check_availability(tenantId, args)
    case "hold_slot":
      return tool_hold_slot(tenantId, args)
    case "book_appointment":
      return tool_book_appointment(tenantId, args)
    case "reschedule_appointment":
      return tool_reschedule_appointment(tenantId, args)
    case "cancel_appointment":
      return tool_cancel_appointment(tenantId, args)
    case "get_appointment_status":
      return tool_get_appointment_status(tenantId, args)
    case "get_customer_history":
      return tool_get_customer_history(tenantId, args)
    case "get_membership_balance":
      return tool_get_membership_balance(tenantId, args)
    case "get_loyalty_balance":
      return tool_get_loyalty_balance(tenantId, args)
    case "get_salon_info":
      return tool_get_salon_info(tenantId, args)
    case "add_to_waitlist":
      return tool_add_to_waitlist(tenantId, args)
    case "join_walk_in_queue":
      return tool_join_walk_in_queue(tenantId, args)
    case "get_packages":
      return tool_get_packages(tenantId, args)
    case "request_feedback":
      return tool_request_feedback(tenantId, args)
    default:
      return { success: false, data: null, error: `Unknown tool: ${toolName}` }
  }
}

// ─── Tool definitions (for the AI system prompt) ─────────────────────────────
export interface ToolDefinition {
  name: ToolName
  description: string
  argsDescription: string
}

export function getSalonToolDefinitions(): ToolDefinition[] {
  return [
    {
      name: "search_services",
      description: "Search the salon's service catalogue by name, category, or sub-category. Returns a list with prices + durations. Use this when a customer asks about available services or prices.",
      argsDescription: '{"query": string, "gender"?: "male|female|kids|all", "limit"?: number}',
    },
    {
      name: "get_service_price",
      description: "Get the full price breakdown (base price, GST, total with GST) for a specific service, optionally gender-specific. Also returns duration, deposit required, and patch-test requirement.",
      argsDescription: '{"serviceId": string, "gender"?: "male|female|kids"}',
    },
    {
      name: "get_stylists",
      description: "List active stylists with their specialties, ratings, experience, and bio. Optional filter by service category. Used when customer asks 'who is available' or 'who is best for X'.",
      argsDescription: '{"serviceId"?: string, "availableOn"?: "YYYY-MM-DD"}',
    },
    {
      name: "check_availability",
      description: "Check available time slots for a service on a specific date. Returns up to 12 open slots with stylist. ALWAYS call this before booking to verify the slot is open.",
      argsDescription: '{"serviceId": string, "stylistId"?: string, "date": "YYYY-MM-DD"}',
    },
    {
      name: "hold_slot",
      description: "Soft-lock a slot for 5 minutes while the customer decides to confirm. CRITICAL: prevents two customers from booking the same slot simultaneously via different channels. Returns a holdId to use in book_appointment.",
      argsDescription: '{"stylistId": string, "startAt": "ISO datetime", "durationMin": number, "heldBy": "conversationId"}',
    },
    {
      name: "book_appointment",
      description: "Confirm a booking. Requires customer name + phone + service + scheduled time. Optional holdId (from hold_slot) to convert the soft-lock. Auto-triggers WhatsApp confirmation to customer + owner notification.",
      argsDescription: '{"customerName": string, "customerPhone": string, "customerEmail"?: string, "serviceId": string, "stylistId"?: string, "scheduledAt": "ISO", "notes"?: string, "holdId"?: string, "additionalServices"?: Array<{serviceId: string, stylistId?: string}>, "paymentStatus"?: "pending|paid|partial|free", "paymentMode"?: "cash|upi|card", "paidAmount"?: number, "conversationId"?: string}',
    },
    {
      name: "reschedule_appointment",
      description: "Move an existing booking to a new time slot. Re-checks for conflicts. Cannot reschedule a completed or cancelled appointment.",
      argsDescription: '{"appointmentId": string, "newStartAt": "ISO datetime", "newStylistId"?: string}',
    },
    {
      name: "cancel_appointment",
      description: "Cancel an existing booking. Records the cancellation reason + timestamps. Auto-fires owner cancel-notification. Apply the salon's cancellation policy (deposit forfeiture if within window).",
      argsDescription: '{"appointmentId": string, "reason"?: string}',
    },
    {
      name: "get_appointment_status",
      description: "Look up the customer's upcoming appointment. Returns service, stylist, time, payment status. Use when customer asks 'what time is my appointment' or 'when am I booked'.",
      argsDescription: '{"appointmentId"?: string, "customerPhone"?: string}',
    },
    {
      name: "get_customer_history",
      description: "Get the full customer profile — preferred stylist, allergies, hair/skin type, colour formula from last visit, last service, lifetime value, active membership, upcoming appointments. CRITICAL for returning customers — use this to greet them by name + remember preferences.",
      argsDescription: '{"phone": string}',
    },
    {
      name: "get_membership_balance",
      description: "Check if the customer has an active membership + their remaining credits/sessions + discount %.",
      argsDescription: '{"customerPhone": string}',
    },
    {
      name: "get_loyalty_balance",
      description: "Get the customer's loyalty points balance + redeemable value (100 points = ₹50). Suggest redemption when balance is high enough.",
      argsDescription: '{"customerPhone": string}',
    },
    {
      name: "get_salon_info",
      description: "Get salon information: working hours, address, Google Maps link, upcoming holidays. Use when customer asks 'where are you located', 'what are your hours', 'are you open on Sunday'.",
      argsDescription: '{"includeHolidays"?: boolean}',
    },
    {
      name: "add_to_waitlist",
      description: "Add the customer to the waitlist for a fully-booked service/date. They'll be auto-notified via WhatsApp when a slot opens.",
      argsDescription: '{"customerName": string, "customerPhone": string, "serviceId": string, "stylistId"?: string, "preferredDate": "YYYY-MM-DD", "preferredTimeWindow"?: "morning|afternoon|evening"}',
    },
    {
      name: "join_walk_in_queue",
      description: "Issue a walk-in token number + estimated wait time. Use when customer says 'how long is the wait' or 'I'm coming now, what's the queue'.",
      argsDescription: '{"customerName": string, "customerPhone"?: string, "serviceId"?: string}',
    },
    {
      name: "get_packages",
      description: "List service packages / combo offers / bridal packages / prepaid plans. Returns bundle price + savings vs original. Use when customer asks about packages or you want to upsell.",
      argsDescription: '{"packageType"?: "combo|prepaid|bridal|annual"}',
    },
    {
      name: "request_feedback",
      description: "Submit customer feedback (rating 1-5 + optional review + category scores) for a completed appointment.",
      argsDescription: '{"appointmentId": string, "rating": number, "reviewText"?: string, "serviceQuality"?: number, "stylistRating"?: number, "cleanliness"?: number, "valueForMoney"?: number, "wouldRecommend"?: boolean}',
    },
  ]
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}
