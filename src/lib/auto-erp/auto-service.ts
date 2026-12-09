// auto-service.ts — Auto Service ERP Phase 1
//
// Single consolidated library for the Auto Service ERP. Exposes ~60 functions
// covering: service packages, bookings, technicians, spare parts, reminders,
// estimates, bays, loyalty, job cards (extended), and reports.
//
// All functions take a `tenantId` first parameter (so they can be called
// directly from tests AND from API routes after auth resolution). They use
// the shared `db` Prisma client and follow existing patterns in api-helpers.

import { db } from "../db"

// ─── Fiscal-year helper (Indian FY April 1 → March 31) ─────────────────────────
export function fiscalYear(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = date.getMonth() // 0=Jan … 3=April
  if (month >= 3) return `${year}-${String(year + 1).slice(-2)}`
  return `${year - 1}-${String(year).slice(-2)}`
}

// ─── Generic sequential number generator ─────────────────────────────────────
// Format: "{prefix}/{fy}/{seq:04d}". `model` is the Prisma delegate (e.g.
// db.autoJobCard), `field` is the column to look at for prefix-counting.
async function sequentialNo(
  model: { count: (args: any) => Promise<number>; findFirst?: (args: any) => Promise<any> },
  where: any,
  prefix: string,
): Promise<string> {
  const count = await model.count({ where })
  return `${prefix}${String(count + 1).padStart(4, "0")}`
}

function safeParseArr(raw: string | null | undefined, fallback: any[] = []): any[] {
  if (!raw) return fallback
  try { return JSON.parse(raw) } catch { return fallback }
}
function safeParseObj(raw: string | null | undefined, fallback: any = {}): any {
  if (!raw) return fallback
  try { return JSON.parse(raw) } catch { return fallback }
}

// ============================================================================
// SERVICE PACKAGES
// ============================================================================

export interface ServicePackageInput {
  name: string
  category: string
  description?: string
  vehicleType?: string
  basePrice: number
  estimatedHours?: number
  includesParts?: any[]
  includesLabor?: any[]
  warrantyDays?: number
  isActive?: boolean
}

export async function createServicePackage(tenantId: string, input: ServicePackageInput) {
  return db.autoServicePackage.create({
    data: {
      tenantId,
      name: input.name,
      category: input.category,
      description: input.description ?? null,
      vehicleType: input.vehicleType ?? "four_wheeler",
      basePrice: input.basePrice,
      estimatedHours: input.estimatedHours ?? 2,
      includesParts: input.includesParts ? JSON.stringify(input.includesParts) : null,
      includesLabor: input.includesLabor ? JSON.stringify(input.includesLabor) : null,
      warrantyDays: input.warrantyDays ?? 0,
      isActive: input.isActive ?? true,
    },
  })
}

export async function listServicePackages(tenantId: string, filter: any = {}) {
  const where: any = { tenantId, isActive: filter.isActive ?? true }
  if (filter.category) where.category = filter.category
  if (filter.vehicleType) where.vehicleType = filter.vehicleType
  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { description: { contains: filter.search } },
    ]
  }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [packages, total] = await Promise.all([
    db.autoServicePackage.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: { _count: { select: { bookings: true } } },
    }),
    db.autoServicePackage.count({ where }),
  ])
  return { packages, total }
}

export async function getServicePackage(tenantId: string, id: string) {
  return db.autoServicePackage.findFirst({
    where: { id, tenantId },
    include: { _count: { select: { bookings: true } } },
  })
}

export async function updateServicePackage(tenantId: string, id: string, patch: any) {
  const existing = await db.autoServicePackage.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Service package not found")
  const data: any = {}
  for (const k of ["name", "category", "description", "vehicleType", "basePrice", "estimatedHours", "warrantyDays", "isActive"]) {
    if (k in patch) data[k] = patch[k]
  }
  if ("includesParts" in patch) data.includesParts = patch.includesParts ? JSON.stringify(patch.includesParts) : null
  if ("includesLabor" in patch) data.includesLabor = patch.includesLabor ? JSON.stringify(patch.includesLabor) : null
  return db.autoServicePackage.update({ where: { id }, data })
}

export async function deleteServicePackage(tenantId: string, id: string) {
  const existing = await db.autoServicePackage.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Service package not found")
  return db.autoServicePackage.update({ where: { id }, data: { isActive: false } })
}

// Helper: list packages applicable to a vehicle (by vehicleType)
export async function listPackagesForVehicle(tenantId: string, vehicleId: string) {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: vehicleId, tenantId } })
  if (!vehicle) throw new Error("Vehicle not found")
  // Determine vehicle type by make/model heuristics — default four_wheeler
  const vehicleType = "four_wheeler"
  return db.autoServicePackage.findMany({
    where: {
      tenantId,
      isActive: true,
      OR: [{ vehicleType }, { vehicleType: "both" }],
    },
    orderBy: { category: "asc" },
  })
}

// ============================================================================
// BOOKINGS
// ============================================================================

export interface BookingInput {
  vehicleId: string
  packageId?: string
  customerName: string
  customerPhone: string
  serviceType: string
  scheduledDate: string | Date
  scheduledSlot: string
  notes?: string
}

const ALL_SLOTS = ["09:00-11:00", "11:00-13:00", "14:00-16:00", "16:00-18:00"]

export async function createBooking(tenantId: string, input: BookingInput) {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: input.vehicleId, tenantId } })
  if (!vehicle) throw new Error("Vehicle not found")
  if (input.packageId) {
    const pkg = await db.autoServicePackage.findFirst({ where: { id: input.packageId, tenantId } })
    if (!pkg) throw new Error("Service package not found")
  }
  return db.autoServiceBooking.create({
    data: {
      tenantId,
      vehicleId: input.vehicleId,
      packageId: input.packageId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      serviceType: input.serviceType,
      scheduledDate: new Date(input.scheduledDate),
      scheduledSlot: input.scheduledSlot,
      status: "booked",
      notes: input.notes ?? null,
    },
    include: { vehicle: true, package: true },
  })
}

export async function listBookings(tenantId: string, filter: any = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.customerPhone) where.customerPhone = { contains: filter.customerPhone }
  if (filter.vehicleId) where.vehicleId = filter.vehicleId
  if (filter.date) {
    const day = new Date(filter.date)
    const start = new Date(day); start.setHours(0, 0, 0, 0)
    const end = new Date(day); end.setHours(23, 59, 59, 999)
    where.scheduledDate = { gte: start, lte: end }
  }
  if (filter.from) where.scheduledDate = { gte: new Date(filter.from) }
  if (filter.to) where.scheduledDate = { ...(where.scheduledDate || {}), lte: new Date(filter.to) }
  if (filter.search) {
    where.OR = [
      { customerName: { contains: filter.search } },
      { customerPhone: { contains: filter.search } },
      { vehicle: { regNumber: { contains: filter.search } } },
    ]
  }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [bookings, total] = await Promise.all([
    db.autoServiceBooking.findMany({
      where,
      orderBy: { scheduledDate: "desc" },
      take,
      skip,
      include: {
        vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true } },
        package: { select: { id: true, name: true, basePrice: true } },
      },
    }),
    db.autoServiceBooking.count({ where }),
  ])
  return { bookings, total }
}

export async function getBooking(tenantId: string, id: string) {
  return db.autoServiceBooking.findFirst({
    where: { id, tenantId },
    include: {
      vehicle: true,
      package: true,
    },
  })
}

export async function confirmBooking(tenantId: string, id: string) {
  const existing = await db.autoServiceBooking.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Booking not found")
  if (existing.status !== "booked") throw new Error(`Cannot confirm booking in status ${existing.status}`)
  return db.autoServiceBooking.update({
    where: { id },
    data: { status: "confirmed" },
    include: { vehicle: true, package: true },
  })
}

export async function startService(tenantId: string, id: string, bayNumber?: string) {
  const existing = await db.autoServiceBooking.findFirst({
    where: { id, tenantId },
    include: { vehicle: true, package: true },
  })
  if (!existing) throw new Error("Booking not found")
  if (!["confirmed", "booked"].includes(existing.status)) {
    throw new Error(`Cannot start service for booking in status ${existing.status}`)
  }
  // Generate job card number "JC/{fy}/0001"
  const fy = fiscalYear()
  const prefix = `JC/${fy}/`
  const jobCardNumber = await sequentialNo(db.autoJobCard as any, { tenantId, jobCardNumber: { startsWith: prefix } }, prefix)

  const jobCard = await db.autoJobCard.create({
    data: {
      tenantId,
      vehicleId: existing.vehicleId,
      jobCardNumber,
      serviceType: existing.serviceType,
      complaints: existing.notes || `Booking for ${existing.customerName}`,
      bayNumber: bayNumber ?? null,
      status: "in-progress",
      notes: `Created from booking ${existing.id}`,
    },
  })

  const updated = await db.autoServiceBooking.update({
    where: { id },
    data: {
      status: "in_bay",
      bayNumber: bayNumber ?? existing.bayNumber,
      jobCardId: jobCard.id,
    },
    include: { vehicle: true, package: true },
  })

  return { booking: updated, jobCard }
}

export async function completeBooking(tenantId: string, id: string) {
  const existing = await db.autoServiceBooking.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Booking not found")
  if (!["in_bay", "in_progress", "confirmed"].includes(existing.status)) {
    throw new Error(`Cannot complete booking in status ${existing.status}`)
  }
  return db.autoServiceBooking.update({
    where: { id },
    data: { status: "completed" },
    include: { vehicle: true, package: true },
  })
}

export async function cancelBooking(tenantId: string, id: string, reason: string) {
  const existing = await db.autoServiceBooking.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Booking not found")
  if (["completed", "cancelled", "no_show"].includes(existing.status)) {
    throw new Error(`Cannot cancel booking in status ${existing.status}`)
  }
  const notes = existing.notes ? `${existing.notes}\n[Cancelled: ${reason}]` : `[Cancelled: ${reason}]`
  return db.autoServiceBooking.update({
    where: { id },
    data: { status: "cancelled", notes },
    include: { vehicle: true, package: true },
  })
}

export async function markNoShow(tenantId: string, id: string) {
  const existing = await db.autoServiceBooking.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Booking not found")
  if (!["booked", "confirmed"].includes(existing.status)) {
    throw new Error(`Cannot mark no-show for booking in status ${existing.status}`)
  }
  return db.autoServiceBooking.update({
    where: { id },
    data: { status: "no_show" },
    include: { vehicle: true, package: true },
  })
}

export async function getAvailableSlots(tenantId: string, date: string | Date) {
  // Default to all 4 slots; subtract any booked slots for the day.
  const day = new Date(date)
  const start = new Date(day); start.setHours(0, 0, 0, 0)
  const end = new Date(day); end.setHours(23, 59, 59, 999)
  const taken = await db.autoServiceBooking.findMany({
    where: {
      tenantId,
      scheduledDate: { gte: start, lte: end },
      status: { in: ["booked", "confirmed", "in_bay", "in_progress"] },
    },
    select: { scheduledSlot: true },
  })
  const takenSet = new Set(taken.map((t) => t.scheduledSlot))
  return ALL_SLOTS.filter((s) => !takenSet.has(s))
}

// ============================================================================
// TECHNICIANS
// ============================================================================

export interface TechnicianInput {
  name: string
  phone?: string
  specialization?: string
  currentBay?: string
  rating?: number
}

export async function createTechnician(tenantId: string, input: TechnicianInput) {
  return db.autoTechnician.create({
    data: {
      tenantId,
      name: input.name,
      phone: input.phone ?? null,
      specialization: input.specialization ?? null,
      currentBay: input.currentBay ?? null,
      rating: input.rating ?? 0,
      isActive: true,
    },
  })
}

export async function listTechnicians(tenantId: string, filter: any = {}) {
  const where: any = { tenantId, isActive: filter.isActive ?? true }
  if (filter.specialization) where.specialization = filter.specialization
  if (filter.search) where.name = { contains: filter.search }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [technicians, total] = await Promise.all([
    db.autoTechnician.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }),
    db.autoTechnician.count({ where }),
  ])
  return { technicians, total }
}

export async function getTechnician(tenantId: string, id: string) {
  return db.autoTechnician.findFirst({ where: { id, tenantId } })
}

export async function updateTechnician(tenantId: string, id: string, patch: any) {
  const existing = await db.autoTechnician.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Technician not found")
  const allowed = ["name", "phone", "specialization", "currentBay", "rating", "isActive"]
  const data: any = {}
  for (const k of allowed) if (k in patch) data[k] = patch[k]
  return db.autoTechnician.update({ where: { id }, data })
}

export async function deleteTechnician(tenantId: string, id: string) {
  const existing = await db.autoTechnician.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Technician not found")
  return db.autoTechnician.update({ where: { id }, data: { isActive: false } })
}

export async function assignTechnicianToJob(tenantId: string, jobCardId: string, technicianId: string) {
  const tech = await db.autoTechnician.findFirst({ where: { id: technicianId, tenantId } })
  if (!tech) throw new Error("Technician not found")
  const job = await db.autoJobCard.findFirst({ where: { id: jobCardId, tenantId } })
  if (!job) throw new Error("Job card not found")
  const updated = await db.autoJobCard.update({
    where: { id: jobCardId },
    data: { assignedTech: tech.name, bayNumber: tech.currentBay ?? job.bayNumber },
  })
  // Bump technician's totalJobs counter + return the refreshed tech
  const refreshedTech = await db.autoTechnician.update({
    where: { id: technicianId },
    data: { totalJobs: { increment: 1 } },
  })
  return { jobCard: updated, technician: refreshedTech }
}

export async function getTechnicianWorkload(tenantId: string, technicianId: string) {
  const tech = await db.autoTechnician.findFirst({ where: { id: technicianId, tenantId } })
  if (!tech) throw new Error("Technician not found")
  const activeJobs = await db.autoJobCard.count({
    where: {
      tenantId,
      assignedTech: tech.name,
      status: { in: ["pending", "diagnosed", "in-progress"] },
    },
  })
  const completedJobs = await db.autoJobCard.count({
    where: {
      tenantId,
      assignedTech: tech.name,
      status: { in: ["completed", "delivered"] },
    },
  })
  return {
    technician: tech,
    activeJobs,
    completedJobs,
    totalAssigned: activeJobs + completedJobs,
  }
}

// ============================================================================
// SPARE PARTS
// ============================================================================

export interface PartInput {
  name: string
  partNumber?: string
  category?: string
  brand?: string
  vehicleModels?: string[]
  unitPrice: number
  costPrice?: number
  stockQuantity?: number
  reorderLevel?: number
  hsnCode?: string
  gstRate?: number
}

export async function createPart(tenantId: string, input: PartInput) {
  return db.autoSparePart.create({
    data: {
      tenantId,
      name: input.name,
      partNumber: input.partNumber ?? null,
      category: input.category ?? "general",
      brand: input.brand ?? null,
      vehicleModels: input.vehicleModels ? JSON.stringify(input.vehicleModels) : null,
      unitPrice: input.unitPrice,
      costPrice: input.costPrice ?? null,
      stockQuantity: input.stockQuantity ?? 0,
      reorderLevel: input.reorderLevel ?? 5,
      hsnCode: input.hsnCode ?? null,
      gstRate: input.gstRate ?? 28,
      isActive: true,
    },
  })
}

export async function listParts(tenantId: string, filter: any = {}) {
  const where: any = { tenantId, isActive: filter.isActive ?? true }
  if (filter.category) where.category = filter.category
  if (filter.brand) where.brand = { contains: filter.brand }
  if (filter.partNumber) where.partNumber = { contains: filter.partNumber }
  // `lowStock` filter is applied post-fetch via getLowStockParts() — SQLite can't
  // compare two columns in a WHERE clause.
  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { partNumber: { contains: filter.search } },
      { brand: { contains: filter.search } },
    ]
  }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [parts, total] = await Promise.all([
    db.autoSparePart.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }),
    db.autoSparePart.count({ where }),
  ])
  return { parts, total }
}

export async function getPart(tenantId: string, id: string) {
  return db.autoSparePart.findFirst({ where: { id, tenantId } })
}

export async function updatePart(tenantId: string, id: string, patch: any) {
  const existing = await db.autoSparePart.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Spare part not found")
  const allowed = ["name", "partNumber", "category", "brand", "unitPrice", "costPrice", "stockQuantity", "reorderLevel", "hsnCode", "gstRate", "isActive"]
  const data: any = {}
  for (const k of allowed) if (k in patch) data[k] = patch[k]
  if ("vehicleModels" in patch) data.vehicleModels = patch.vehicleModels ? JSON.stringify(patch.vehicleModels) : null
  return db.autoSparePart.update({ where: { id }, data })
}

export async function deletePart(tenantId: string, id: string) {
  const existing = await db.autoSparePart.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Spare part not found")
  return db.autoSparePart.update({ where: { id }, data: { isActive: false } })
}

export interface StockDeductItem {
  partId: string
  qty: number
}

export async function deductPartsFromStock(tenantId: string, items: StockDeductItem[]) {
  const results: any[] = []
  for (const it of items) {
    const part = await db.autoSparePart.findFirst({ where: { id: it.partId, tenantId } })
    if (!part) throw new Error(`Part ${it.partId} not found`)
    if (part.stockQuantity < it.qty) throw new Error(`Insufficient stock for ${part.name} (have ${part.stockQuantity}, need ${it.qty})`)
    const updated = await db.autoSparePart.update({
      where: { id: it.partId },
      data: { stockQuantity: { decrement: it.qty } },
    })
    results.push({ partId: it.partId, name: part.name, newStock: updated.stockQuantity })
  }
  return results
}

export async function restockPart(tenantId: string, partId: string, qty: number) {
  const part = await db.autoSparePart.findFirst({ where: { id: partId, tenantId } })
  if (!part) throw new Error("Spare part not found")
  return db.autoSparePart.update({
    where: { id: partId },
    data: { stockQuantity: { increment: qty } },
  })
}

export async function getLowStockParts(tenantId: string) {
  const parts = await db.autoSparePart.findMany({
    where: { tenantId, isActive: true, stockQuantity: { lte: 5 } },
    orderBy: { stockQuantity: "asc" },
  })
  // Filter where stockQuantity <= reorderLevel (SQLite doesn't support field comparison in where)
  return parts.filter((p) => p.stockQuantity <= p.reorderLevel)
}

// ============================================================================
// REMINDERS
// ============================================================================

export async function generateReminders(tenantId: string) {
  const now = new Date()
  const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000) // next 30 days
  const vehicles = await db.autoVehicle.findMany({
    where: {
      tenantId,
      OR: [
        { nextServiceDue: { gte: now, lte: horizon } },
        { insuranceExpiry: { gte: now, lte: horizon } },
        { pucExpiry: { gte: now, lte: horizon } },
      ],
    },
  })

  const created: any[] = []
  for (const v of vehicles) {
    // Service due reminder
    if (v.nextServiceDue && v.nextServiceDue >= now && v.nextServiceDue <= horizon) {
      const exists = await db.autoServiceReminder.findFirst({
        where: { tenantId, vehicleId: v.id, reminderType: "service_due", status: "pending" },
      })
      if (!exists) {
        const r = await db.autoServiceReminder.create({
          data: {
            tenantId,
            vehicleId: v.id,
            reminderType: "service_due",
            dueDate: v.nextServiceDue,
            message: `Hi ${v.ownerName}, your ${v.make} ${v.model} (${v.regNumber}) is due for service on ${v.nextServiceDue.toDateString()}. Book now!`,
            channel: "whatsapp",
            status: "pending",
          },
        })
        created.push(r)
      }
    }
    // Insurance due
    if (v.insuranceExpiry && v.insuranceExpiry >= now && v.insuranceExpiry <= horizon) {
      const exists = await db.autoServiceReminder.findFirst({
        where: { tenantId, vehicleId: v.id, reminderType: "insurance_due", status: "pending" },
      })
      if (!exists) {
        const r = await db.autoServiceReminder.create({
          data: {
            tenantId,
            vehicleId: v.id,
            reminderType: "insurance_due",
            dueDate: v.insuranceExpiry,
            message: `Hi ${v.ownerName}, your vehicle insurance for ${v.regNumber} expires on ${v.insuranceExpiry.toDateString()}. Renew now!`,
            channel: "whatsapp",
            status: "pending",
          },
        })
        created.push(r)
      }
    }
    // PUC due
    if (v.pucExpiry && v.pucExpiry >= now && v.pucExpiry <= horizon) {
      const exists = await db.autoServiceReminder.findFirst({
        where: { tenantId, vehicleId: v.id, reminderType: "puc_due", status: "pending" },
      })
      if (!exists) {
        const r = await db.autoServiceReminder.create({
          data: {
            tenantId,
            vehicleId: v.id,
            reminderType: "puc_due",
            dueDate: v.pucExpiry,
            message: `Hi ${v.ownerName}, your PUC certificate for ${v.regNumber} expires on ${v.pucExpiry.toDateString()}. Get it renewed!`,
            channel: "whatsapp",
            status: "pending",
          },
        })
        created.push(r)
      }
    }
  }
  return { generated: created.length, reminders: created }
}

export async function listReminders(tenantId: string, filter: any = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.reminderType) where.reminderType = filter.reminderType
  if (filter.vehicleId) where.vehicleId = filter.vehicleId
  if (filter.from) where.dueDate = { gte: new Date(filter.from) }
  if (filter.to) where.dueDate = { ...(where.dueDate || {}), lte: new Date(filter.to) }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [reminders, total] = await Promise.all([
    db.autoServiceReminder.findMany({
      where,
      orderBy: { dueDate: "asc" },
      take,
      skip,
      include: { vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true } } },
    }),
    db.autoServiceReminder.count({ where }),
  ])
  return { reminders, total }
}

export async function sendReminder(tenantId: string, reminderId: string) {
  const r = await db.autoServiceReminder.findFirst({
    where: { id: reminderId, tenantId },
    include: { vehicle: true },
  })
  if (!r) throw new Error("Reminder not found")
  if (r.status === "sent") throw new Error("Reminder already sent")
  // No actual gateway wiring in Phase 1 — just mark as sent
  return db.autoServiceReminder.update({
    where: { id: reminderId },
    data: { status: "sent", sentAt: new Date() },
  })
}

export async function sendPendingReminders(tenantId: string) {
  const pending = await db.autoServiceReminder.findMany({
    where: { tenantId, status: "pending" },
    include: { vehicle: true },
  })
  const sent: any[] = []
  for (const r of pending) {
    const updated = await db.autoServiceReminder.update({
      where: { id: r.id },
      data: { status: "sent", sentAt: new Date() },
    })
    sent.push(updated)
  }
  return { sentCount: sent.length, reminders: sent }
}

// ============================================================================
// ESTIMATES
// ============================================================================

export interface EstimateInput {
  vehicleId: string
  customerName: string
  customerPhone: string
  complaints: string[]
  diagnosis?: string
  items?: any[] // [{type, name, qty, unitPrice, total}]
  laborTotal?: number
  partsTotal?: number
  gstAmount?: number
  grandTotal?: number
  validUntil?: string | Date
}

export async function createEstimate(tenantId: string, input: EstimateInput) {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: input.vehicleId, tenantId } })
  if (!vehicle) throw new Error("Vehicle not found")
  // Sequential estimate number "EST/{fy}/0001"
  const fy = fiscalYear()
  const prefix = `EST/${fy}/`
  const estimateNumber = await sequentialNo(db.autoServiceEstimate as any, { tenantId, estimateNumber: { startsWith: prefix } }, prefix)

  const items = input.items ?? []
  const laborTotal = input.laborTotal ?? items.filter((i) => i.type === "labor").reduce((s, i) => s + (i.total ?? i.qty * i.unitPrice), 0)
  const partsTotal = input.partsTotal ?? items.filter((i) => i.type === "part").reduce((s, i) => s + (i.total ?? i.qty * i.unitPrice), 0)
  const subtotal = laborTotal + partsTotal
  const gstAmount = input.gstAmount ?? Math.round(subtotal * 0.18 * 100) / 100
  const grandTotal = input.grandTotal ?? subtotal + gstAmount

  return db.autoServiceEstimate.create({
    data: {
      tenantId,
      vehicleId: input.vehicleId,
      estimateNumber,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      complaints: JSON.stringify(input.complaints),
      diagnosis: input.diagnosis ?? null,
      itemsJson: JSON.stringify(items),
      laborTotal,
      partsTotal,
      gstAmount,
      grandTotal,
      status: "draft",
      validUntil: input.validUntil ? new Date(input.validUntil) : null,
    },
    include: { vehicle: true },
  })
}

export async function listEstimates(tenantId: string, filter: any = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.vehicleId) where.vehicleId = filter.vehicleId
  if (filter.customerPhone) where.customerPhone = { contains: filter.customerPhone }
  if (filter.search) {
    where.OR = [
      { estimateNumber: { contains: filter.search } },
      { customerName: { contains: filter.search } },
      { customerPhone: { contains: filter.search } },
    ]
  }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [estimates, total] = await Promise.all([
    db.autoServiceEstimate.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: { vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true } } },
    }),
    db.autoServiceEstimate.count({ where }),
  ])
  return { estimates, total }
}

export async function getEstimate(tenantId: string, id: string) {
  return db.autoServiceEstimate.findFirst({
    where: { id, tenantId },
    include: { vehicle: true },
  })
}

export async function updateEstimate(tenantId: string, id: string, patch: any) {
  const existing = await db.autoServiceEstimate.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Estimate not found")
  const data: any = {}
  for (const k of ["customerName", "customerPhone", "diagnosis", "laborTotal", "partsTotal", "gstAmount", "grandTotal", "status"]) {
    if (k in patch) data[k] = patch[k]
  }
  if ("complaints" in patch) data.complaints = JSON.stringify(patch.complaints)
  if ("items" in patch) data.itemsJson = JSON.stringify(patch.items)
  if ("validUntil" in patch) data.validUntil = patch.validUntil ? new Date(patch.validUntil) : null
  return db.autoServiceEstimate.update({ where: { id }, data, include: { vehicle: true } })
}

export async function approveEstimate(tenantId: string, id: string) {
  const existing = await db.autoServiceEstimate.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Estimate not found")
  if (!["draft", "sent", "rejected"].includes(existing.status)) {
    throw new Error(`Cannot approve estimate in status ${existing.status}`)
  }
  return db.autoServiceEstimate.update({
    where: { id },
    data: { status: "approved" },
    include: { vehicle: true },
  })
}

export async function rejectEstimate(tenantId: string, id: string) {
  const existing = await db.autoServiceEstimate.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Estimate not found")
  if (["converted", "approved"].includes(existing.status)) {
    throw new Error(`Cannot reject estimate in status ${existing.status}`)
  }
  return db.autoServiceEstimate.update({
    where: { id },
    data: { status: "rejected" },
    include: { vehicle: true },
  })
}

export async function convertEstimateToJobCard(tenantId: string, id: string) {
  const est = await db.autoServiceEstimate.findFirst({
    where: { id, tenantId },
    include: { vehicle: true },
  })
  if (!est) throw new Error("Estimate not found")
  if (est.status !== "approved") throw new Error(`Estimate must be approved before conversion (current: ${est.status})`)

  const fy = fiscalYear()
  const prefix = `JC/${fy}/`
  const jobCardNumber = await sequentialNo(db.autoJobCard as any, { tenantId, jobCardNumber: { startsWith: prefix } }, prefix)

  const items = safeParseArr(est.itemsJson)
  const laborCharge = est.laborTotal
  const partsTotal = est.partsTotal
  const gstAmount = est.gstAmount
  const grandTotal = est.grandTotal

  const jobCard = await db.autoJobCard.create({
    data: {
      tenantId,
      vehicleId: est.vehicleId,
      jobCardNumber,
      serviceType: "custom",
      complaints: est.complaints,
      diagnosis: est.diagnosis ?? undefined,
      workDone: JSON.stringify(items.filter((i: any) => i.type === "labor")),
      partsUsed: JSON.stringify(items.filter((i: any) => i.type === "part")),
      laborCharge,
      partsTotal,
      totalAmount: grandTotal - gstAmount,
      grandTotal,
      gstAmount,
      estimateAmount: est.grandTotal,
      status: "pending",
      notes: `Created from estimate ${est.estimateNumber}`,
    },
  })

  const updated = await db.autoServiceEstimate.update({
    where: { id: est.id },
    data: { status: "converted", jobCardId: jobCard.id },
  })

  return { jobCard, estimate: updated }
}

// ============================================================================
// BAYS
// ============================================================================

export interface BayInput {
  bayNumber: string
  bayType?: string
  isActive?: boolean
}

export async function createBay(tenantId: string, input: BayInput) {
  const existing = await db.autoBay.findFirst({ where: { tenantId, bayNumber: input.bayNumber } })
  if (existing) throw new Error("Bay with this number already exists")
  return db.autoBay.create({
    data: {
      tenantId,
      bayNumber: input.bayNumber,
      bayType: input.bayType ?? "general",
      isActive: input.isActive ?? true,
    },
  })
}

export async function listBays(tenantId: string) {
  return db.autoBay.findMany({
    where: { tenantId },
    orderBy: { bayNumber: "asc" },
  })
}

export async function updateBay(tenantId: string, id: string, patch: any) {
  const existing = await db.autoBay.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Bay not found")
  const data: any = {}
  for (const k of ["bayNumber", "bayType", "isActive"]) if (k in patch) data[k] = patch[k]
  return db.autoBay.update({ where: { id }, data })
}

export async function deleteBay(tenantId: string, id: string) {
  const existing = await db.autoBay.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Bay not found")
  return db.autoBay.update({ where: { id }, data: { isActive: false } })
}

export async function assignJobToBay(tenantId: string, bayId: string, jobCardId: string) {
  const bay = await db.autoBay.findFirst({ where: { id: bayId, tenantId } })
  if (!bay) throw new Error("Bay not found")
  const job = await db.autoJobCard.findFirst({ where: { id: jobCardId, tenantId } })
  if (!job) throw new Error("Job card not found")
  await db.autoJobCard.update({
    where: { id: jobCardId },
    data: { bayNumber: bay.bayNumber, status: job.status === "pending" ? "in-progress" : job.status },
  })
  return db.autoBay.update({ where: { id: bayId }, data: { currentJobCardId: jobCardId } })
}

export async function releaseBay(tenantId: string, bayId: string) {
  const bay = await db.autoBay.findFirst({ where: { id: bayId, tenantId } })
  if (!bay) throw new Error("Bay not found")
  if (bay.currentJobCardId) {
    // Clear bayNumber on the job card so it's no longer "in" this bay
    await db.autoJobCard.updateMany({
      where: { id: bay.currentJobCardId, tenantId },
      data: { bayNumber: null },
    })
  }
  return db.autoBay.update({ where: { id: bayId }, data: { currentJobCardId: null } })
}

// ============================================================================
// LOYALTY
// ============================================================================

export async function getOrCreateLoyaltyCard(tenantId: string, customerPhone: string, customerName?: string) {
  const existing = await db.autoLoyaltyCard.findUnique({
    where: { tenantId_customerPhone: { tenantId, customerPhone } },
  })
  if (existing) return existing
  return db.autoLoyaltyCard.create({
    data: {
      tenantId,
      customerPhone,
      customerName: customerName ?? null,
      tier: "bronze",
    },
  })
}

function tierForSpent(totalSpent: number): string {
  if (totalSpent >= 50000) return "gold"
  if (totalSpent >= 20000) return "silver"
  return "bronze"
}

export async function earnPoints(tenantId: string, customerPhone: string, amount: number) {
  const card = await getOrCreateLoyaltyCard(tenantId, customerPhone)
  const pointsEarned = Math.floor(amount / 100) // 1 point per ₹100
  const newTotalSpent = card.totalSpent + amount
  const newPointsBalance = card.pointsBalance + pointsEarned
  const newTotalServices = card.totalServices + 1
  const newTier = tierForSpent(newTotalSpent)
  // Every 5 paid services earns 1 free service
  const freeServicesEarned = card.freeServicesEarned + (newTotalServices % 5 === 0 ? 1 : 0)
  return db.autoLoyaltyCard.update({
    where: { id: card.id },
    data: {
      pointsBalance: newPointsBalance,
      totalSpent: newTotalSpent,
      totalServices: newTotalServices,
      freeServicesEarned,
      tier: newTier,
    },
  })
}

export async function redeemFreeService(tenantId: string, customerPhone: string) {
  const card = await getOrCreateLoyaltyCard(tenantId, customerPhone)
  if (card.freeServicesEarned - card.freeServicesUsed <= 0) {
    throw new Error("No free services available to redeem")
  }
  return db.autoLoyaltyCard.update({
    where: { id: card.id },
    data: { freeServicesUsed: { increment: 1 } },
  })
}

export async function checkFreeServiceEligibility(tenantId: string, customerPhone: string) {
  const card = await getOrCreateLoyaltyCard(tenantId, customerPhone)
  const eligible = card.totalServices >= 5 && card.freeServicesEarned - card.freeServicesUsed > 0
  return {
    eligible,
    totalPaidServices: card.totalServices,
    freeServicesEarned: card.freeServicesEarned,
    freeServicesUsed: card.freeServicesUsed,
    freeServicesAvailable: card.freeServicesEarned - card.freeServicesUsed,
    tier: card.tier,
    pointsBalance: card.pointsBalance,
  }
}

export async function getLoyaltyStats(tenantId: string) {
  const [totalCards, tierAgg] = await Promise.all([
    db.autoLoyaltyCard.count({ where: { tenantId } }),
    db.autoLoyaltyCard.groupBy({ by: ["tier"], where: { tenantId }, _count: true }),
  ])
  const tierDistribution = tierAgg.reduce((acc, t) => ({ ...acc, [t.tier]: t._count }), {} as Record<string, number>)
  return { totalCards, tierDistribution }
}

// ============================================================================
// JOB CARDS (extended)
// ============================================================================

export interface JobCardInput {
  vehicleId: string
  serviceType?: string
  complaints: string
  diagnosis?: string
  workDone?: any[]
  partsUsed?: any[]
  laborCharge?: number
  partsTotal?: number
  totalAmount?: number
  priority?: string
  assignedTech?: string
  estimatedDelivery?: string | Date
  notes?: string
  bayNumber?: string
}

export async function createJobCard(tenantId: string, input: JobCardInput) {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: input.vehicleId, tenantId } })
  if (!vehicle) throw new Error("Vehicle not found")
  const fy = fiscalYear()
  const prefix = `JC/${fy}/`
  const jobCardNumber = await sequentialNo(db.autoJobCard as any, { tenantId, jobCardNumber: { startsWith: prefix } }, prefix)

  const laborCharge = input.laborCharge ?? 0
  const partsTotal = input.partsTotal ?? 0
  const totalAmount = input.totalAmount ?? laborCharge + partsTotal

  return db.autoJobCard.create({
    data: {
      tenantId,
      vehicleId: input.vehicleId,
      jobCardNumber,
      serviceType: input.serviceType ?? "periodic",
      complaints: input.complaints,
      diagnosis: input.diagnosis ?? null,
      workDone: input.workDone ? JSON.stringify(input.workDone) : null,
      partsUsed: input.partsUsed ? JSON.stringify(input.partsUsed) : null,
      laborCharge,
      partsTotal,
      totalAmount,
      priority: input.priority ?? "normal",
      assignedTech: input.assignedTech ?? null,
      bayNumber: input.bayNumber ?? null,
      estimatedDelivery: input.estimatedDelivery ? new Date(input.estimatedDelivery) : null,
      notes: input.notes ?? null,
      status: "pending",
    },
    include: { vehicle: true },
  })
}

export async function listJobCards(tenantId: string, filter: any = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.priority) where.priority = filter.priority
  if (filter.serviceType) where.serviceType = filter.serviceType
  if (filter.vehicleId) where.vehicleId = filter.vehicleId
  if (filter.assignedTech) where.assignedTech = { contains: filter.assignedTech }
  if (filter.bayNumber) where.bayNumber = filter.bayNumber
  if (filter.paymentStatus) where.paymentStatus = filter.paymentStatus
  if (filter.from) where.createdAt = { gte: new Date(filter.from) }
  if (filter.to) where.createdAt = { ...(where.createdAt || {}), lte: new Date(filter.to) }
  if (filter.search) {
    where.OR = [
      { jobCardNumber: { contains: filter.search } },
      { complaints: { contains: filter.search } },
      { diagnosis: { contains: filter.search } },
      { vehicle: { regNumber: { contains: filter.search } } },
      { vehicle: { ownerName: { contains: filter.search } } },
      { vehicle: { ownerPhone: { contains: filter.search } } },
    ]
  }
  const take = Math.min(filter.limit ?? 100, 500)
  const skip = filter.skip ?? 0
  const [jobCards, total, byStatus, byPriority] = await Promise.all([
    db.autoJobCard.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      skip,
      include: {
        vehicle: { select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true, fuelType: true, odometer: true } },
      },
    }),
    db.autoJobCard.count({ where }),
    db.autoJobCard.groupBy({ by: ["status"], where: { tenantId }, _count: true }),
    db.autoJobCard.groupBy({ by: ["priority"], where: { tenantId }, _count: true }),
  ])
  return {
    jobCards,
    total,
    byStatus: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {} as Record<string, number>),
    byPriority: byPriority.reduce((acc, p) => ({ ...acc, [p.priority]: p._count }), {} as Record<string, number>),
  }
}

export async function getJobCard(tenantId: string, id: string) {
  return db.autoJobCard.findFirst({
    where: { id, tenantId },
    include: { vehicle: true },
  })
}

export async function updateJobCard(tenantId: string, id: string, patch: any) {
  const existing = await db.autoJobCard.findFirst({ where: { id, tenantId } })
  if (!existing) throw new Error("Job card not found")
  const data: any = {}
  for (const k of ["serviceType", "complaints", "diagnosis", "laborCharge", "partsTotal", "totalAmount", "status", "priority", "assignedTech", "notes", "bayNumber", "estimateAmount", "discountAmount", "gstAmount", "grandTotal", "paidAmount", "paymentStatus", "paymentMode", "customerApproval"]) {
    if (k in patch) data[k] = patch[k]
  }
  if ("estimatedDelivery" in patch) data.estimatedDelivery = patch.estimatedDelivery ? new Date(patch.estimatedDelivery) : null
  if ("workDone" in patch) data.workDone = patch.workDone ? JSON.stringify(patch.workDone) : null
  if ("partsUsed" in patch) data.partsUsed = patch.partsUsed ? JSON.stringify(patch.partsUsed) : null
  if ("customerApprovedAt" in patch) data.customerApprovedAt = patch.customerApprovedAt ? new Date(patch.customerApprovedAt) : null
  return db.autoJobCard.update({ where: { id }, data, include: { vehicle: true } })
}

export interface WorkItem {
  description: string
  laborCost: number
  partsCost?: number
}

export async function addWorkItem(tenantId: string, jobCardId: string, item: WorkItem) {
  const job = await db.autoJobCard.findFirst({ where: { id: jobCardId, tenantId } })
  if (!job) throw new Error("Job card not found")
  const workDone = safeParseArr(job.workDone, [])
  workDone.push(item)
  const newLabor = job.laborCharge + (item.laborCost || 0)
  const newParts = job.partsTotal + (item.partsCost || 0)
  const newTotal = newLabor + newParts
  return db.autoJobCard.update({
    where: { id: jobCardId },
    data: {
      workDone: JSON.stringify(workDone),
      laborCharge: newLabor,
      partsTotal: newParts,
      totalAmount: newTotal,
    },
    include: { vehicle: true },
  })
}

export async function addPartUsed(tenantId: string, jobCardId: string, partId: string, qty: number) {
  const part = await db.autoSparePart.findFirst({ where: { id: partId, tenantId } })
  if (!part) throw new Error("Spare part not found")
  if (part.stockQuantity < qty) throw new Error(`Insufficient stock for ${part.name} (have ${part.stockQuantity}, need ${qty})`)
  const job = await db.autoJobCard.findFirst({ where: { id: jobCardId, tenantId } })
  if (!job) throw new Error("Job card not found")

  // Deduct stock
  await db.autoSparePart.update({
    where: { id: partId },
    data: { stockQuantity: { decrement: qty } },
  })

  const partsUsed = safeParseArr(job.partsUsed, [])
  partsUsed.push({
    partId,
    partName: part.name,
    partNumber: part.partNumber,
    qty,
    unitPrice: part.unitPrice,
    total: part.unitPrice * qty,
  })
  const addedPartsCost = part.unitPrice * qty
  const newPartsTotal = job.partsTotal + addedPartsCost
  const newTotal = job.laborCharge + newPartsTotal

  return db.autoJobCard.update({
    where: { id: jobCardId },
    data: {
      partsUsed: JSON.stringify(partsUsed),
      partsTotal: newPartsTotal,
      totalAmount: newTotal,
    },
    include: { vehicle: true },
  })
}

export async function calculateTotal(tenantId: string, jobCardId: string) {
  const job = await db.autoJobCard.findFirst({ where: { id: jobCardId, tenantId } })
  if (!job) throw new Error("Job card not found")
  // Recalculate from workDone + partsUsed JSON
  const workDone = safeParseArr(job.workDone, [])
  const partsUsed = safeParseArr(job.partsUsed, [])
  const laborFromWork = workDone.reduce((s: number, w: any) => s + (Number(w.laborCost) || 0), 0)
  const partsFromJson = partsUsed.reduce((s: number, p: any) => s + (Number(p.total) || Number(p.qty) * Number(p.unitPrice) || 0), 0)
  // Take the larger of (sum from JSON) vs (stored column) — JSON is the source of truth
  const laborCharge = laborFromWork || job.laborCharge
  const partsTotal = partsFromJson || job.partsTotal
  const subtotal = laborCharge + partsTotal
  const gstAmount = job.gstAmount > 0 ? job.gstAmount : Math.round(subtotal * 0.18 * 100) / 100
  const discount = job.discountAmount || 0
  const grandTotal = Math.max(0, subtotal + gstAmount - discount)
  return db.autoJobCard.update({
    where: { id: jobCardId },
    data: {
      laborCharge,
      partsTotal,
      totalAmount: subtotal,
      gstAmount,
      grandTotal,
      paymentStatus: job.paidAmount >= grandTotal ? "paid" : job.paidAmount > 0 ? "partial" : "unpaid",
    },
    include: { vehicle: true },
  })
}

export async function completeJobCard(tenantId: string, id: string) {
  const job = await db.autoJobCard.findFirst({
    where: { id, tenantId },
    include: { vehicle: true },
  })
  if (!job) throw new Error("Job card not found")
  if (job.status === "completed" || job.status === "delivered") {
    throw new Error(`Job card already in status ${job.status}`)
  }

  // Recalc totals first
  const recalced = await calculateTotal(tenantId, id)

  // Create service record if not already
  const existingRecord = await db.autoServiceRecord.findFirst({
    where: { jobCardId: id, tenantId },
  })
  let serviceRecord = existingRecord
  if (!existingRecord) {
    const workSummary = job.workDone || job.diagnosis || job.complaints
    const nextDueDate = new Date(Date.now() + (job.vehicle.serviceIntervalDays || 180) * 24 * 60 * 60 * 1000)
    const nextOdo = (job.vehicle.odometer || 0) + (job.vehicle.serviceIntervalKm || 10000)
    serviceRecord = await db.autoServiceRecord.create({
      data: {
        tenantId,
        vehicleId: job.vehicleId,
        jobCardId: id,
        serviceDate: new Date(),
        odometer: job.vehicle.odometer,
        serviceType: job.serviceType || "custom",
        workSummary: typeof workSummary === "string" ? workSummary : JSON.stringify(workSummary),
        totalCost: recalced.grandTotal || recalced.totalAmount,
        nextServiceDue: nextDueDate,
        nextServiceOdometer: nextOdo,
      },
    })
  }

  // Update vehicle last-service info + nextServiceDue
  await db.autoVehicle.update({
    where: { id: job.vehicleId },
    data: {
      lastServiceDate: new Date(),
      lastServiceOdometer: job.vehicle.odometer,
      nextServiceDue: serviceRecord?.nextServiceDue ?? null,
    },
  })

  return db.autoJobCard.update({
    where: { id },
    data: { status: "completed", completedAt: new Date() },
    include: { vehicle: true },
  })
}

export async function deliverVehicle(tenantId: string, id: string, paymentMode: string) {
  const job = await db.autoJobCard.findFirst({
    where: { id, tenantId },
    include: { vehicle: true },
  })
  if (!job) throw new Error("Job card not found")
  if (job.status !== "completed") throw new Error(`Job card must be completed before delivery (current: ${job.status})`)

  // Ensure totals are computed
  const recalced = await calculateTotal(tenantId, id)
  const grandTotal = recalced.grandTotal || recalced.totalAmount

  // Generate invoice number "INV/{fy}/0001"
  const fy = fiscalYear()
  const prefix = `INV/${fy}/`
  const invoiceNumber = await sequentialNo(db.universalInvoice as any, { tenantId, invoiceNumber: { startsWith: prefix } }, prefix)

  const invoice = await db.$transaction(async (tx) => {
    const inv = await tx.universalInvoice.create({
      data: {
        tenantId,
        kind: "invoice",
        invoiceNumber,
        customerName: job.vehicle.ownerName,
        customerPhone: job.vehicle.ownerPhone,
        status: "paid",
        paymentStatus: "paid",
        paymentMethod: paymentMode,
        issuedAt: new Date(),
        subtotalServices: job.laborCharge,
        subtotalProducts: job.partsTotal,
        totalTaxable: job.laborCharge + job.partsTotal,
        cgstAmount: job.gstAmount ? job.gstAmount / 2 : 0,
        sgstAmount: job.gstAmount ? job.gstAmount / 2 : 0,
        igstAmount: 0,
        grandTotal,
        paidAmount: grandTotal,
        balanceDue: 0,
        notes: `Invoice for job card ${job.jobCardNumber}`,
        templateName: "auto_service",
        createdBy: "owner",
      },
    })

    // Line items: one for labor, one per part used
    let sortOrder = 1
    const workDone = safeParseArr(job.workDone, [])
    for (const w of workDone) {
      await tx.universalInvoiceItem.create({
        data: {
          tenantId,
          invoiceId: inv.id,
          itemType: "service",
          name: w.description || "Labor / Service",
          quantity: 1,
          unit: "job",
          unitPrice: Number(w.laborCost) || 0,
          gstRate: 18,
          cgstAmount: (Number(w.laborCost) || 0) * 0.09,
          sgstAmount: (Number(w.laborCost) || 0) * 0.09,
          taxableAmount: Number(w.laborCost) || 0,
          totalAmount: Number(w.laborCost) || 0,
          sortOrder: sortOrder++,
        },
      })
    }
    const partsUsed = safeParseArr(job.partsUsed, [])
    for (const p of partsUsed) {
      const lineTotal = (Number(p.total) || Number(p.qty) * Number(p.unitPrice) || 0)
      await tx.universalInvoiceItem.create({
        data: {
          tenantId,
          invoiceId: inv.id,
          itemType: "product",
          referenceId: p.partId,
          referenceType: "AutoSparePart",
          name: p.partName || "Spare part",
          quantity: Number(p.qty) || 1,
          unit: "pcs",
          unitPrice: Number(p.unitPrice) || 0,
          gstRate: 28,
          cgstAmount: lineTotal * 0.14,
          sgstAmount: lineTotal * 0.14,
          taxableAmount: lineTotal,
          totalAmount: lineTotal,
          sortOrder: sortOrder++,
        },
      })
    }
    return inv
  })

  // Update job card: delivered + paid
  const updated = await db.autoJobCard.update({
    where: { id },
    data: {
      status: "delivered",
      deliveredAt: new Date(),
      paymentMode,
      paidAmount: grandTotal,
      paymentStatus: "paid",
      invoiceNumber,
      universalInvoiceId: invoice.id,
    },
    include: { vehicle: true },
  })

  // Award loyalty points (1 per ₹100) for the customer's phone
  try {
    await earnPoints(tenantId, job.vehicle.ownerPhone, grandTotal)
  } catch (e) {
    // Loyalty should never block delivery
  }

  // Release the bay if assigned
  if (job.bayNumber) {
    const bay = await db.autoBay.findFirst({ where: { tenantId, bayNumber: job.bayNumber } })
    if (bay && bay.currentJobCardId === id) {
      await db.autoBay.update({ where: { id: bay.id }, data: { currentJobCardId: null } })
    }
  }

  return { jobCard: updated, invoice }
}

export async function getJobCardStats(tenantId: string, dateRange?: { from?: string; to?: string }) {
  const where: any = { tenantId }
  if (dateRange?.from) where.createdAt = { gte: new Date(dateRange.from) }
  if (dateRange?.to) where.createdAt = { ...(where.createdAt || {}), lte: new Date(dateRange.to) }
  const [total, byStatus, byPriority, byServiceType, revenueAgg, avgAgg] = await Promise.all([
    db.autoJobCard.count({ where }),
    db.autoJobCard.groupBy({ by: ["status"], where, _count: true }),
    db.autoJobCard.groupBy({ by: ["priority"], where, _count: true }),
    db.autoJobCard.groupBy({ by: ["serviceType"], where, _count: true }),
    db.autoJobCard.aggregate({ where: { ...where, status: { in: ["completed", "delivered"] } }, _sum: { totalAmount: true, laborCharge: true, partsTotal: true, grandTotal: true } }),
    db.autoJobCard.aggregate({ where: { ...where, status: { in: ["completed", "delivered"] } }, _avg: { grandTotal: true } }),
  ])
  return {
    total,
    byStatus: byStatus.reduce((a, s) => ({ ...a, [s.status]: s._count }), {} as Record<string, number>),
    byPriority: byPriority.reduce((a, p) => ({ ...a, [p.priority]: p._count }), {} as Record<string, number>),
    byServiceType: byServiceType.reduce((a, s) => ({ ...a, [s.serviceType]: s._count }), {} as Record<string, number>),
    revenue: {
      totalAmount: revenueAgg._sum.totalAmount || 0,
      labor: revenueAgg._sum.laborCharge || 0,
      parts: revenueAgg._sum.partsTotal || 0,
      grandTotal: revenueAgg._sum.grandTotal || 0,
    },
    avgJobValue: avgAgg._avg.grandTotal || 0,
  }
}

// ============================================================================
// REPORTS
// ============================================================================

export async function getDashboardStats(tenantId: string) {
  const now = new Date()
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0)
  const endToday = new Date(now); endToday.setHours(23, 59, 59, 999)
  const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)

  const [
    totalVehicles,
    todayBookings,
    pendingJobs,
    inProgressJobs,
    completedToday,
    deliveredToday,
    revenueAgg,
    dueServicesCount,
    dueInsuranceCount,
    duePucCount,
    lowStockCount,
    activeBays,
    loyaltyCards,
  ] = await Promise.all([
    db.autoVehicle.count({ where: { tenantId } }),
    db.autoServiceBooking.count({ where: { tenantId, scheduledDate: { gte: startToday, lte: endToday }, status: { in: ["booked", "confirmed", "in_bay"] } } }),
    db.autoJobCard.count({ where: { tenantId, status: "pending" } }),
    db.autoJobCard.count({ where: { tenantId, status: "in-progress" } }),
    db.autoJobCard.count({ where: { tenantId, status: "completed", completedAt: { gte: startToday, lte: endToday } } }),
    db.autoJobCard.count({ where: { tenantId, status: "delivered", deliveredAt: { gte: startToday, lte: endToday } } }),
    db.autoJobCard.aggregate({
      where: { tenantId, status: { in: ["completed", "delivered"] }, completedAt: { gte: startToday, lte: endToday } },
      _sum: { grandTotal: true, totalAmount: true },
    }),
    db.autoVehicle.count({ where: { tenantId, nextServiceDue: { gte: now, lte: horizon } } }),
    db.autoVehicle.count({ where: { tenantId, insuranceExpiry: { gte: now, lte: horizon } } }),
    db.autoVehicle.count({ where: { tenantId, pucExpiry: { gte: now, lte: horizon } } }),
    db.autoSparePart.count({ where: { tenantId, isActive: true, stockQuantity: { lte: 5 } } }),
    db.autoBay.count({ where: { tenantId, isActive: true } }),
    db.autoLoyaltyCard.count({ where: { tenantId } }),
  ])

  return {
    summary: {
      totalVehicles,
      todayBookings,
      pendingJobs,
      inProgressJobs,
      completedToday,
      deliveredToday,
      revenueToday: revenueAgg._sum.grandTotal || revenueAgg._sum.totalAmount || 0,
      dueServicesCount,
      dueInsuranceCount,
      duePucCount,
      lowStockCount,
      activeBays,
      loyaltyCards,
    },
    asOf: now.toISOString(),
  }
}

export async function getRevenueReport(tenantId: string, dateRange: { from: string; to: string }) {
  const from = new Date(dateRange.from)
  const to = new Date(dateRange.to)
  const where = {
    tenantId,
    status: { in: ["completed", "delivered"] as string[] },
    completedAt: { gte: from, lte: to },
  }
  const [agg, byServiceType, byDay, topVehicles] = await Promise.all([
    db.autoJobCard.aggregate({
      where,
      _sum: { laborCharge: true, partsTotal: true, totalAmount: true, grandTotal: true, gstAmount: true, discountAmount: true },
      _count: true,
    }),
    db.autoJobCard.groupBy({
      by: ["serviceType"],
      where,
      _sum: { grandTotal: true },
      _count: true,
    }),
    db.autoJobCard.findMany({
      where,
      select: { grandTotal: true, completedAt: true, jobCardNumber: true },
      orderBy: { completedAt: "asc" },
    }),
    db.autoJobCard.groupBy({
      by: ["vehicleId"],
      where,
      _sum: { grandTotal: true },
      _count: true,
      orderBy: { _sum: { grandTotal: "desc" } },
      take: 10,
    }),
  ])
  const vehicleIds = topVehicles.map((v) => v.vehicleId)
  const vehicles = await db.autoVehicle.findMany({
    where: { id: { in: vehicleIds } },
    select: { id: true, regNumber: true, make: true, model: true, ownerName: true },
  })
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]))
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    totals: {
      jobCount: agg._count,
      laborRevenue: agg._sum.laborCharge || 0,
      partsRevenue: agg._sum.partsTotal || 0,
      grossRevenue: agg._sum.totalAmount || 0,
      grandTotal: agg._sum.grandTotal || 0,
      gstCollected: agg._sum.gstAmount || 0,
      discountGiven: agg._sum.discountAmount || 0,
    },
    byServiceType: byServiceType.map((s) => ({
      serviceType: s.serviceType,
      count: s._count,
      revenue: s._sum.grandTotal || 0,
    })),
    dailyTrend: byDay,
    topVehicles: topVehicles.map((v) => ({
      vehicle: vehicleMap.get(v.vehicleId),
      jobCount: v._count,
      revenue: v._sum.grandTotal || 0,
    })),
  }
}

export async function getVehicleHistory(tenantId: string, vehicleId: string) {
  const vehicle = await db.autoVehicle.findFirst({
    where: { id: vehicleId, tenantId },
    include: {
      jobCards: { orderBy: { createdAt: "desc" }, take: 100 },
      serviceHistory: { orderBy: { serviceDate: "desc" }, take: 100 },
      bookings: { orderBy: { scheduledDate: "desc" }, take: 50, include: { package: true } },
      estimates: { orderBy: { createdAt: "desc" }, take: 50 },
    },
  })
  if (!vehicle) throw new Error("Vehicle not found")
  // Build a timeline merging service records + job cards + bookings + estimates
  const timeline: any[] = []
  for (const sr of vehicle.serviceHistory) {
    timeline.push({
      type: "service_record",
      date: sr.serviceDate,
      id: sr.id,
      serviceType: sr.serviceType,
      odometer: sr.odometer,
      totalCost: sr.totalCost,
      workSummary: sr.workSummary,
      nextServiceDue: sr.nextServiceDue,
    })
  }
  for (const jc of vehicle.jobCards) {
    timeline.push({
      type: "job_card",
      date: jc.createdAt,
      id: jc.id,
      jobCardNumber: jc.jobCardNumber,
      status: jc.status,
      serviceType: jc.serviceType,
      totalAmount: jc.totalAmount,
      grandTotal: jc.grandTotal,
      bayNumber: jc.bayNumber,
      assignedTech: jc.assignedTech,
    })
  }
  for (const b of vehicle.bookings) {
    timeline.push({
      type: "booking",
      date: b.scheduledDate,
      id: b.id,
      status: b.status,
      serviceType: b.serviceType,
      slot: b.scheduledSlot,
      packageName: b.package?.name,
    })
  }
  for (const e of vehicle.estimates) {
    timeline.push({
      type: "estimate",
      date: e.createdAt,
      id: e.id,
      estimateNumber: e.estimateNumber,
      status: e.status,
      grandTotal: e.grandTotal,
    })
  }
  timeline.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
  return {
    vehicle,
    summary: {
      totalJobCards: vehicle.jobCards.length,
      totalServiceRecords: vehicle.serviceHistory.length,
      totalBookings: vehicle.bookings.length,
      totalEstimates: vehicle.estimates.length,
      lastServiceDate: vehicle.lastServiceDate,
      nextServiceDue: vehicle.nextServiceDue,
    },
    timeline,
  }
}

export async function getDueServicesReport(tenantId: string) {
  const now = new Date()
  const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
  const vehicles = await db.autoVehicle.findMany({
    where: {
      tenantId,
      OR: [
        { nextServiceDue: { gte: now, lte: horizon } },
        { insuranceExpiry: { gte: now, lte: horizon } },
        { pucExpiry: { gte: now, lte: horizon } },
      ],
    },
    orderBy: { nextServiceDue: "asc" },
    include: {
      _count: { select: { jobCards: true, serviceHistory: true } },
    },
  })
  const result = vehicles.map((v) => ({
    id: v.id,
    regNumber: v.regNumber,
    make: v.make,
    model: v.model,
    ownerName: v.ownerName,
    ownerPhone: v.ownerPhone,
    nextServiceDue: v.nextServiceDue,
    insuranceExpiry: v.insuranceExpiry,
    pucExpiry: v.pucExpiry,
    lastServiceDate: v.lastServiceDate,
    lastServiceOdometer: v.lastServiceOdometer,
    serviceIntervalDays: v.serviceIntervalDays,
    totalJobCards: (v as any)._count?.jobCards || 0,
    totalServiceRecords: (v as any)._count?.serviceHistory || 0,
  }))
  return {
    asOf: now.toISOString(),
    horizon: horizon.toISOString(),
    totalDue: result.length,
    vehicles: result,
  }
}
