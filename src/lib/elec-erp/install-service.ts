// install-service.ts — Installation booking lifecycle.
//
// Electronics ERP Phase 1.
//
// For appliances (TV, AC, washing machine, refrigerator, water purifier) and
// some electronics (smart-home, CCTV, soundbars), the sale triggers a FREE
// installation visit. Lifecycle:
//
//   requested → confirmed → in_progress → completed
//                       ↘ rescheduled → confirmed
//                       ↘ cancelled
//
// Each booking has a 6-char confirmation code that the customer can scan or
// click from WhatsApp. The code uniquely identifies the booking globally
// (ElecInstallBooking.confirmationCode @@unique).

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface InstallBookingInput {
  saleId: string
  serialId?: string | null
  customerName?: string
  customerPhone?: string
  customerAddress?: string
  customerZone?: string | null
  preferredDate: Date
  preferredSlot: string // "AM" | "PM" | "09:00-11:00"
}

export interface InstallListFilter {
  status?: string
  technicianId?: string
  customerPhone?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

// ─── createInstallBooking ──────────────────────────────────────────────────────

export async function createInstallBooking(
  tenantId: string,
  input: InstallBookingInput,
) {
  const sale = await db.elecSale.findFirst({
    where: { id: input.saleId, tenantId },
    select: {
      id: true, productId: true, customerName: true, customerPhone: true,
      installationStatus: true,
    },
  })
  if (!sale) throw new Error(`Sale ${input.saleId} not found`)

  const confirmationCode = await generateConfirmationCode()

  const booking = await db.elecInstallBooking.create({
    data: {
      tenantId,
      saleId: input.saleId,
      productId: sale.productId,
      serialId: input.serialId ?? null,
      customerName: input.customerName ?? sale.customerName,
      customerPhone: input.customerPhone ?? sale.customerPhone,
      customerAddress: input.customerAddress || "",
      customerZone: input.customerZone ?? null,
      preferredDate: input.preferredDate,
      preferredSlot: input.preferredSlot,
      status: "requested",
      confirmationCode,
    },
  })

  await db.elecSale.update({
    where: { id: input.saleId },
    data: { installationStatus: "scheduled" },
  })

  return booking
}

// ─── Reads ─────────────────────────────────────────────────────────────────────

export async function getInstallBookings(
  tenantId: string,
  filter: InstallListFilter,
): Promise<{ bookings: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.technicianId) where.assignedTechnicianId = filter.technicianId
  if (filter.customerPhone) where.customerPhone = filter.customerPhone
  if (filter.dateRange) {
    where.preferredDate = {}
    if (filter.dateRange.from) where.preferredDate.gte = filter.dateRange.from
    if (filter.dateRange.to) where.preferredDate.lte = filter.dateRange.to
  }

  const [bookings, total] = await Promise.all([
    db.elecInstallBooking.findMany({
      where,
      orderBy: { preferredDate: "asc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
        product: { select: { id: true, name: true, brand: true, model: true, category: true } },
        serial: { select: { id: true, serialNumber: true, imei1: true } },
        technician: { select: { id: true, name: true, phone: true } },
      },
    }),
    db.elecInstallBooking.count({ where }),
  ])

  return { bookings, total, page: filter.page, pageSize: filter.pageSize }
}

export async function getInstallBooking(tenantId: string, bookingId: string) {
  return db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    include: {
      sale: { select: { id: true, invoiceNumber: true, saleDate: true, customerName: true, customerPhone: true } },
      product: { select: { id: true, name: true, brand: true, model: true, category: true } },
      serial: { select: { id: true, serialNumber: true, imei1: true } },
      technician: { select: { id: true, name: true, phone: true, rating: true } },
    },
  })
}

export async function getInstallByConfirmationCode(code: string) {
  return db.elecInstallBooking.findUnique({
    where: { confirmationCode: code.toUpperCase() },
    include: {
      sale: { select: { id: true, invoiceNumber: true, customerName: true, customerPhone: true } },
      product: { select: { id: true, name: true, brand: true, model: true, category: true } },
      technician: { select: { id: true, name: true, phone: true } },
    },
  })
}

// ─── Lifecycle transitions ─────────────────────────────────────────────────────

export async function assignInstallTechnician(
  tenantId: string,
  bookingId: string,
  technicianId: string,
) {
  const booking = await db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    select: { id: true, status: true, preferredDate: true, preferredSlot: true },
  })
  if (!booking) throw new Error(`Booking ${bookingId} not found`)
  if (!["requested", "confirmed"].includes(booking.status)) {
    throw new Error(`Cannot assign technician to booking in ${booking.status} state`)
  }

  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId, isActive: true },
    select: { id: true },
  })
  if (!tech) throw new Error(`Technician ${technicianId} not found or inactive`)

  // Compute scheduledAt = preferredDate at preferredSlot start time.
  const scheduledAt = slotStartDate(booking.preferredDate, booking.preferredSlot)

  return db.$transaction(async (tx) => {
    const updated = await tx.elecInstallBooking.update({
      where: { id: bookingId },
      data: {
        assignedTechnicianId: technicianId,
        status: "confirmed",
        scheduledAt,
      },
    })

    await tx.elecTechnician.update({
      where: { id: technicianId },
      data: { totalJobsOpen: { increment: 1 } },
    })

    return updated
  })
}

export async function confirmScheduled(tenantId: string, bookingId: string) {
  const booking = await db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    select: { id: true, status: true, preferredDate: true, preferredSlot: true },
  })
  if (!booking) throw new Error(`Booking ${bookingId} not found`)
  if (booking.status !== "requested") {
    throw new Error(`Only requested bookings can be confirmed (current: ${booking.status})`)
  }

  const scheduledAt = slotStartDate(booking.preferredDate, booking.preferredSlot)

  return db.elecInstallBooking.update({
    where: { id: bookingId },
    data: { status: "confirmed", scheduledAt },
  })
}

export async function markInstallInProgress(
  tenantId: string,
  bookingId: string,
  arrivedAt: Date = new Date(),
) {
  const booking = await db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    select: { id: true, status: true },
  })
  if (!booking) throw new Error(`Booking ${bookingId} not found`)
  if (!["confirmed", "rescheduled"].includes(booking.status)) {
    throw new Error(`Cannot start a booking in ${booking.status} state`)
  }

  return db.elecInstallBooking.update({
    where: { id: bookingId },
    data: { status: "in_progress", arrivedAt },
  })
}

export async function markInstallCompleted(
  tenantId: string,
  bookingId: string,
  input: {
    installPhotosJson?: string
    customerRating?: number
    customerFeedback?: string
  },
) {
  const booking = await db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    select: { id: true, saleId: true, status: true, assignedTechnicianId: true },
  })
  if (!booking) throw new Error(`Booking ${bookingId} not found`)
  if (booking.status !== "in_progress") {
    throw new Error(`Cannot complete a booking in ${booking.status} state`)
  }

  return db.$transaction(async (tx) => {
    const updated = await tx.elecInstallBooking.update({
      where: { id: bookingId },
      data: {
        status: "completed",
        completedAt: new Date(),
        installPhotosJson: input.installPhotosJson ?? null,
        customerRating: input.customerRating ?? null,
        customerFeedback: input.customerFeedback ?? null,
      },
    })

    await tx.elecSale.update({
      where: { id: booking.saleId },
      data: {
        installationStatus: "completed",
        installationDate: new Date(),
      },
    })

    if (booking.assignedTechnicianId) {
      const tech = await tx.elecTechnician.findUnique({
        where: { id: booking.assignedTechnicianId },
        select: { totalJobsCompleted: true, totalJobsOpen: true, rating: true, ratingCount: true },
      })
      if (tech) {
        const patch: any = {
          totalJobsCompleted: (tech.totalJobsCompleted || 0) + 1,
          totalJobsOpen: Math.max(0, (tech.totalJobsOpen || 0) - 1),
        }
        if (input.customerRating) {
          const newCount = (tech.ratingCount || 0) + 1
          const newAvg = ((tech.rating || 0) * (tech.ratingCount || 0) + input.customerRating) / newCount
          patch.rating = Math.round(newAvg * 100) / 100
          patch.ratingCount = newCount
        }
        await tx.elecTechnician.update({ where: { id: booking.assignedTechnicianId }, data: patch })
      }
    }

    return updated
  })
}

export async function rescheduleInstall(
  tenantId: string,
  bookingId: string,
  newDate: Date,
  newSlot: string,
) {
  const booking = await db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    select: { id: true, status: true },
  })
  if (!booking) throw new Error(`Booking ${bookingId} not found`)
  if (["completed", "cancelled"].includes(booking.status)) {
    throw new Error(`Cannot reschedule a ${booking.status} booking`)
  }

  const scheduledAt = slotStartDate(newDate, newSlot)
  return db.elecInstallBooking.update({
    where: { id: bookingId },
    data: {
      preferredDate: newDate,
      preferredSlot: newSlot,
      scheduledAt,
      status: "rescheduled",
    },
  })
}

export async function cancelInstall(
  tenantId: string,
  bookingId: string,
  reason: string,
) {
  const booking = await db.elecInstallBooking.findFirst({
    where: { id: bookingId, tenantId },
    select: { id: true, status: true, saleId: true, assignedTechnicianId: true },
  })
  if (!booking) throw new Error(`Booking ${bookingId} not found`)
  if (booking.status === "completed") {
    throw new Error(`Cannot cancel a completed booking`)
  }

  return db.$transaction(async (tx) => {
    const updated = await tx.elecInstallBooking.update({
      where: { id: bookingId },
      data: {
        status: "cancelled",
        notes: reason,
      },
    })

    await tx.elecSale.update({
      where: { id: booking.saleId },
      data: { installationStatus: "failed" },
    })

    if (booking.assignedTechnicianId) {
      const tech = await tx.elecTechnician.findUnique({
        where: { id: booking.assignedTechnicianId },
        select: { totalJobsOpen: true },
      })
      if (tech) {
        await tx.elecTechnician.update({
          where: { id: booking.assignedTechnicianId },
          data: { totalJobsOpen: Math.max(0, (tech.totalJobsOpen || 0) - 1) },
        })
      }
    }

    return updated
  })
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function generateConfirmationCode(): Promise<string> {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no ambiguous chars (O/0/I/1)
  for (let attempt = 0; attempt < 8; attempt++) {
    let code = ""
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)]
    }
    const exists = await db.elecInstallBooking.findUnique({
      where: { confirmationCode: code },
      select: { id: true },
    })
    if (!exists) return code
  }
  // Fallback: append a timestamp suffix.
  return `ELEC${Date.now().toString(36).toUpperCase().slice(-4)}`
}

function slotStartDate(date: Date, slot: string): Date {
  // Parse slot into an hour: 09:00-11:00 → 09:00; "AM" → 09:00; "PM" → 13:00.
  const out = new Date(date)
  if (/^\d{2}:\d{2}/.test(slot)) {
    const [h, m] = slot.split(/[:\-]/).map(Number)
    out.setHours(h, m || 0, 0, 0)
  } else if (slot.toUpperCase() === "PM") {
    out.setHours(13, 0, 0, 0)
  } else {
    out.setHours(9, 0, 0, 0)
  }
  return out
}
