// customer-portal-service.ts — Phase 3: Customer-facing portal API.
//
// Lets customers look up their vehicles, service history, upcoming services,
// and book services themselves via a public portal (no auth required —
// identified by phone number).

import { db } from "../db"
import { createChatWithRetry } from "../ai"

export interface CustomerVehicleSummary {
  id: string
  regNumber: string
  make: string
  model: string
  year: number | null
  fuelType: string
  odometer: number
  nextServiceDue: string | null
  lastServiceDate: string | null
}

export async function getCustomerVehicles(phone: string): Promise<CustomerVehicleSummary[]> {
  if (!phone) return []
  const vehicles = await db.autoVehicle.findMany({
    where: { ownerPhone: { contains: phone.replace(/\D/g, "") } },
    select: { id: true, regNumber: true, make: true, model: true, year: true, fuelType: true, odometer: true, nextServiceDue: true, lastServiceDate: true },
    take: 20,
  })
  return vehicles.map(v => ({
    ...v,
    nextServiceDue: v.nextServiceDue?.toISOString() || null,
    lastServiceDate: v.lastServiceDate?.toISOString() || null,
  }))
}

export interface CustomerServiceHistoryEntry {
  date: string
  serviceType: string
  vehicleReg: string
  workSummary: string
  totalCost: number
  jobCardNumber: string | null
}

export async function getCustomerServiceHistory(phone: string): Promise<CustomerServiceHistoryEntry[]> {
  if (!phone) return []
  const vehicles = await db.autoVehicle.findMany({ where: { ownerPhone: { contains: phone.replace(/\D/g, "") } }, select: { id: true, regNumber: true } })
  if (vehicles.length === 0) return []
  const vehicleIds = vehicles.map(v => v.id)
  const regMap = new Map(vehicles.map(v => [v.id, v.regNumber]))

  const records = await db.autoServiceRecord.findMany({
    where: { vehicleId: { in: vehicleIds } },
    orderBy: { serviceDate: "desc" },
    take: 50,
    select: { serviceDate: true, serviceType: true, vehicleId: true, workSummary: true, totalCost: true, jobCardId: true },
  })

  const jobCardMap = new Map<string, string>()
  const jobCards = await db.autoJobCard.findMany({ where: { id: { in: records.map(r => r.jobCardId).filter(Boolean) as string[] } }, select: { id: true, jobCardNumber: true } })
  for (const jc of jobCards) jobCardMap.set(jc.id, jc.jobCardNumber)

  return records.map(r => ({
    date: r.serviceDate.toISOString(),
    serviceType: r.serviceType,
    vehicleReg: regMap.get(r.vehicleId) || "Unknown",
    workSummary: r.workSummary,
    totalCost: r.totalCost,
    jobCardNumber: r.jobCardId ? jobCardMap.get(r.jobCardId) || null : null,
  }))
}

export interface UpcomingServiceEntry {
  vehicleId: string
  regNumber: string
  make: string
  model: string
  nextServiceDue: string | null
  daysUntilDue: number
  isOverdue: boolean
}

export async function getCustomerUpcomingServices(phone: string): Promise<UpcomingServiceEntry[]> {
  if (!phone) return []
  const vehicles = await db.autoVehicle.findMany({
    where: { ownerPhone: { contains: phone.replace(/\D/g, "") }, nextServiceDue: { not: null } },
    select: { id: true, regNumber: true, make: true, model: true, nextServiceDue: true },
    take: 20,
  })
  const now = Date.now()
  return vehicles.map(v => {
    const due = v.nextServiceDue!
    const daysUntilDue = Math.floor((due.getTime() - now) / 86400000)
    return {
      vehicleId: v.id,
      regNumber: v.regNumber,
      make: v.make,
      model: v.model,
      nextServiceDue: due.toISOString(),
      daysUntilDue,
      isOverdue: daysUntilDue < 0,
    }
  }).sort((a, b) => a.daysUntilDue - b.daysUntilDue)
}

export async function bookServiceFromPortal(
  phone: string,
  vehicleId: string,
  date: string,
  slot: string,
  serviceType?: string
): Promise<{ bookingId: string; status: string } | null> {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: vehicleId, ownerPhone: { contains: phone.replace(/\D/g, "") } }, select: { id: true, ownerName: true, ownerPhone: true } })
  if (!vehicle) return null

  const booking = await db.autoServiceBooking.create({
    data: {
      tenantId: (await db.autoVehicle.findUnique({ where: { id: vehicleId }, select: { tenantId: true } }))!.tenantId,
      vehicleId,
      customerName: vehicle.ownerName,
      customerPhone: vehicle.ownerPhone,
      serviceType: serviceType || "periodic",
      scheduledDate: new Date(date),
      scheduledSlot: slot,
      status: "booked",
    },
  })
  return { bookingId: booking.id, status: "booked" }
}
