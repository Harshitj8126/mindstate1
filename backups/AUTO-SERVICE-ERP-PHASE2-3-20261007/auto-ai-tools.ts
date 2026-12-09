// auto-ai-tools.ts — Phase 2: AI tools for the Auto Service ERP agent registry.
//
// 6 tools that let the AI Copilot + customer-facing agent interact with
// the Auto Service ERP. Registered in tool-registry.ts with
// industries: ["auto_service"].

import { db } from "../db"
import { createChatWithRetry } from "../ai"

export interface AutoToolResult {
  success: boolean
  data: any
  error?: string
}

// 1. search_vehicles — search by reg/owner/phone
export async function tool_search_vehicles(tenantId: string, args: { query: string }): Promise<AutoToolResult> {
  const query = String(args.query || "").trim()
  if (!query) return { success: false, data: null, error: "Query is required" }
  const vehicles = await db.autoVehicle.findMany({
    where: {
      tenantId,
      OR: [
        { regNumber: { contains: query } },
        { ownerName: { contains: query } },
        { ownerPhone: { contains: query } },
        { make: { contains: query } },
        { model: { contains: query } },
      ],
    },
    take: 10,
    select: { id: true, regNumber: true, make: true, model: true, year: true, fuelType: true, ownerName: true, ownerPhone: true, odometer: true, nextServiceDue: true },
  })
  return { success: true, data: vehicles }
}

// 2. get_vehicle_history — full service timeline
export async function tool_get_vehicle_history(tenantId: string, args: { vehicleId: string }): Promise<AutoToolResult> {
  if (!args.vehicleId) return { success: false, data: null, error: "vehicleId is required" }
  const [serviceRecords, jobCards, estimates] = await Promise.all([
    db.autoServiceRecord.findMany({ where: { tenantId, vehicleId: args.vehicleId }, orderBy: { serviceDate: "desc" }, take: 20 }),
    db.autoJobCard.findMany({ where: { tenantId, vehicleId: args.vehicleId }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.autoServiceEstimate.findMany({ where: { tenantId, vehicleId: args.vehicleId }, orderBy: { createdAt: "desc" }, take: 10 }),
  ])
  return { success: true, data: { serviceRecords: serviceRecords.length, jobCards: jobCards.length, estimates: estimates.length, timeline: [...serviceRecords.map(r => ({ type: "service", date: r.serviceDate, summary: r.workSummary, cost: r.totalCost })), ...jobCards.map(j => ({ type: "jobcard", date: j.createdAt, status: j.status, total: j.grandTotal }))] } }
}

// 3. create_booking — NL booking creation
export async function tool_create_booking(tenantId: string, args: { vehicleId: string; serviceType?: string; scheduledDate?: string; scheduledSlot?: string; customerName?: string; customerPhone?: string }): Promise<AutoToolResult> {
  if (!args.vehicleId) return { success: false, data: null, error: "vehicleId is required" }
  const vehicle = await db.autoVehicle.findFirst({ where: { id: args.vehicleId, tenantId }, select: { id: true, ownerName: true, ownerPhone: true } })
  if (!vehicle) return { success: false, data: null, error: "Vehicle not found" }
  const booking = await db.autoServiceBooking.create({
    data: {
      tenantId, vehicleId: args.vehicleId,
      customerName: args.customerName || vehicle.ownerName,
      customerPhone: args.customerPhone || vehicle.ownerPhone,
      serviceType: args.serviceType || "periodic",
      scheduledDate: args.scheduledDate ? new Date(args.scheduledDate) : new Date(Date.now() + 86400000),
      scheduledSlot: args.scheduledSlot || "09:00-11:00",
      status: "booked",
    },
  })
  return { success: true, data: { id: booking.id, status: "booked", scheduledDate: booking.scheduledDate, slot: booking.scheduledSlot } }
}

// 4. create_estimate — NL estimate creation
export async function tool_create_estimate(tenantId: string, args: { vehicleId: string; customerName?: string; customerPhone?: string; complaints?: string[]; items?: Array<{ type: string; name: string; qty: number; unitPrice: number }> }): Promise<AutoToolResult> {
  if (!args.vehicleId) return { success: false, data: null, error: "vehicleId is required" }
  const vehicle = await db.autoVehicle.findFirst({ where: { id: args.vehicleId, tenantId }, select: { id: true, ownerName: true, ownerPhone: true } })
  if (!vehicle) return { success: false, data: null, error: "Vehicle not found" }
  const count = await db.autoServiceEstimate.count({ where: { tenantId } })
  const estimateNumber = `EST/${new Date().getFullYear()}-${String(new Date().getFullYear() + 1).slice(-2)}/${String(count + 1).padStart(4, "0")}`
  const items = args.items || []
  const laborTotal = items.filter(i => i.type === "labor").reduce((s, i) => s + i.unitPrice * i.qty, 0)
  const partsTotal = items.filter(i => i.type === "part").reduce((s, i) => s + i.unitPrice * i.qty, 0)
  const gstAmount = Math.round((laborTotal + partsTotal) * 0.28 * 100) / 100
  const grandTotal = laborTotal + partsTotal + gstAmount
  const estimate = await db.autoServiceEstimate.create({
    data: {
      tenantId, vehicleId: args.vehicleId, estimateNumber,
      customerName: args.customerName || vehicle.ownerName,
      customerPhone: args.customerPhone || vehicle.ownerPhone,
      complaints: JSON.stringify(args.complaints || []),
      itemsJson: JSON.stringify(items),
      laborTotal, partsTotal, gstAmount, grandTotal,
      status: "draft",
    },
  })
  return { success: true, data: { id: estimate.id, estimateNumber, grandTotal } }
}

// 5. check_due_services — vehicles due for service
export async function tool_check_due_services(tenantId: string, _args: any): Promise<AutoToolResult> {
  const now = new Date()
  const thirtyDays = new Date(now.getTime() + 30 * 86400000)
  const vehicles = await db.autoVehicle.findMany({
    where: { tenantId, nextServiceDue: { lte: thirtyDays } },
    select: { id: true, regNumber: true, make: true, model: true, ownerName: true, ownerPhone: true, nextServiceDue: true, lastServiceDate: true, lastServiceOdometer: true, odometer: true, serviceIntervalKm: true },
    take: 50,
    orderBy: { nextServiceDue: "asc" },
  })
  return { success: true, data: vehicles.map(v => ({ ...v, regNumber: v.regNumber, vehicle: `${v.make} ${v.model}`, dueDate: v.nextServiceDue?.toISOString(), daysOverdue: v.nextServiceDue ? Math.floor((now.getTime() - v.nextServiceDue.getTime()) / 86400000) : 0 })) }
}

// 6. get_job_status — job card status lookup
export async function tool_get_job_status(tenantId: string, args: { jobCardId?: string; jobCardNumber?: string }): Promise<AutoToolResult> {
  const where: any = { tenantId }
  if (args.jobCardId) where.id = args.jobCardId
  else if (args.jobCardNumber) where.jobCardNumber = args.jobCardNumber
  else return { success: false, data: null, error: "jobCardId or jobCardNumber required" }
  const job = await db.autoJobCard.findFirst({ where, include: { vehicle: { select: { regNumber: true, make: true, model: true } } } })
  if (!job) return { success: false, data: null, error: "Job card not found" }
  return { success: true, data: { id: job.id, jobCardNumber: job.jobCardNumber, status: job.status, vehicle: `${job.vehicle.make} ${job.vehicle.model} (${job.vehicle.regNumber})`, grandTotal: job.grandTotal, assignedTech: job.assignedTech, bayNumber: job.bayNumber, createdAt: job.createdAt, completedAt: job.completedAt } }
}

// ─── Tool definitions for the registry ──────────────────────────────────────
export const AUTO_AI_TOOLS = [
  { name: "search_vehicles", description: "Search vehicles by registration number, owner name, phone, make, or model.", params: { query: { type: "string", description: "Search query", required: true } } },
  { name: "get_vehicle_history", description: "Get the full service history timeline for a vehicle.", params: { vehicleId: { type: "string", description: "Vehicle ID", required: true } } },
  { name: "create_auto_booking", description: "Create a service booking for a vehicle.", params: { vehicleId: { type: "string", description: "Vehicle ID", required: true }, serviceType: { type: "string", description: "Service type: periodic|repair|accident" }, scheduledDate: { type: "string", description: "ISO date" }, scheduledSlot: { type: "string", description: "Time slot: 09:00-11:00" } } },
  { name: "create_auto_estimate", description: "Create a service estimate for a vehicle.", params: { vehicleId: { type: "string", description: "Vehicle ID", required: true }, complaints: { type: "array", description: "List of complaints" }, items: { type: "array", description: "Estimate items" } } },
  { name: "check_due_services", description: "Get vehicles due for service in the next 30 days.", params: {} },
  { name: "get_job_status", description: "Look up a job card's status.", params: { jobCardId: { type: "string", description: "Job card ID" }, jobCardNumber: { type: "string", description: "Job card number" } } },
]

export async function executeAutoAiTool(tenantId: string, toolName: string, args: any): Promise<AutoToolResult> {
  switch (toolName) {
    case "search_vehicles": return tool_search_vehicles(tenantId, args)
    case "get_vehicle_history": return tool_get_vehicle_history(tenantId, args)
    case "create_auto_booking": return tool_create_booking(tenantId, args)
    case "create_auto_estimate": return tool_create_estimate(tenantId, args)
    case "check_due_services": return tool_check_due_services(tenantId, args)
    case "get_job_status": return tool_get_job_status(tenantId, args)
    default: return { success: false, data: null, error: `Unknown tool: ${toolName}` }
  }
}
