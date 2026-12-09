// timesheet-service.ts — MSME time tracking + auto-billing.
//
// MSME ERP Phase 2.

import { db } from "../db"

export interface TimesheetInput {
  serviceRequestId?: string
  projectId?: string
  employeeContactId: string
  employeeName: string
  date: Date
  startTime: Date
  endTime?: Date
  durationMinutes?: number
  activityDescription?: string
  billable?: boolean
  billingRatePerHour?: number
}

export async function logTime(tenantId: string, input: TimesheetInput) {
  // Auto-compute durationMinutes if endTime is provided.
  let durationMinutes = input.durationMinutes || 0
  if (input.endTime) {
    durationMinutes = Math.round((input.endTime.getTime() - input.startTime.getTime()) / (60 * 1000))
  }
  if (durationMinutes <= 0) throw new Error("durationMinutes must be > 0 (or provide startTime + endTime)")

  // If billable=true and serviceRequestId is set, look up the service's defaultPrice
  // (for pricingModel="hourly") and set billingRatePerHour if not provided.
  let billingRatePerHour = input.billingRatePerHour
  if (input.billable !== false && input.serviceRequestId && !billingRatePerHour) {
    const sr = await db.msmeServiceRequest.findFirst({
      where: { id: input.serviceRequestId, tenantId },
      select: { serviceId: true },
    })
    if (sr?.serviceId) {
      const service = await db.msmeService.findFirst({
        where: { id: sr.serviceId },
        select: { pricingModel: true, defaultPrice: true },
      })
      if (service?.pricingModel === "hourly") {
        billingRatePerHour = service.defaultPrice
      }
    }
  }

  return db.msmeTimesheet.create({
    data: {
      tenantId,
      serviceRequestId: input.serviceRequestId || null,
      projectId: input.projectId || null,
      employeeContactId: input.employeeContactId,
      employeeName: input.employeeName,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime || null,
      durationMinutes,
      activityDescription: input.activityDescription || null,
      billable: input.billable ?? true,
      billingRatePerHour: billingRatePerHour || null,
      billed: false,
    },
  })
}

export async function getTimesheets(
  tenantId: string,
  filter: {
    serviceRequestId?: string; projectId?: string; employeeContactId?: string;
    startDate?: Date; endDate?: Date; billable?: boolean; billed?: boolean;
  } = {},
) {
  const where: any = { tenantId }
  if (filter.serviceRequestId) where.serviceRequestId = filter.serviceRequestId
  if (filter.projectId) where.projectId = filter.projectId
  if (filter.employeeContactId) where.employeeContactId = filter.employeeContactId
  if (filter.billable !== undefined) where.billable = filter.billable
  if (filter.billed !== undefined) where.billed = filter.billed
  if (filter.startDate || filter.endDate) {
    where.date = {}
    if (filter.startDate) where.date.gte = filter.startDate
    if (filter.endDate) where.date.lte = filter.endDate
  }
  return db.msmeTimesheet.findMany({
    where,
    orderBy: { date: "desc" },
    select: {
      id: true, employeeName: true, date: true, startTime: true, endTime: true,
      durationMinutes: true, activityDescription: true, billable: true,
      billingRatePerHour: true, billed: true, invoiceId: true,
      serviceRequest: { select: { serviceRequestId: true, title: true } },
      project: { select: { projectNumber: true, title: true } },
    },
  })
}

export async function updateTimesheet(
  tenantId: string,
  timesheetId: string,
  patch: Partial<TimesheetInput>,
) {
  const existing = await db.msmeTimesheet.findFirst({
    where: { id: timesheetId, tenantId },
    select: { id: true, billed: true },
  })
  if (!existing) throw new Error(`Timesheet ${timesheetId} not found`)
  if (existing.billed) throw new Error("Cannot edit a billed timesheet")

  let durationMinutes: number | undefined
  if (patch.endTime && patch.startTime) {
    durationMinutes = Math.round((patch.endTime.getTime() - patch.startTime.getTime()) / (60 * 1000))
  } else if (patch.durationMinutes !== undefined) {
    durationMinutes = patch.durationMinutes
  }

  return db.msmeTimesheet.update({
    where: { id: timesheetId },
    data: {
      ...(patch.activityDescription !== undefined ? { activityDescription: patch.activityDescription } : {}),
      ...(patch.billable !== undefined ? { billable: patch.billable } : {}),
      ...(patch.billingRatePerHour !== undefined ? { billingRatePerHour: patch.billingRatePerHour } : {}),
      ...(durationMinutes !== undefined ? { durationMinutes } : {}),
      ...(patch.endTime !== undefined ? { endTime: patch.endTime } : {}),
    },
  })
}

export async function deleteTimesheet(tenantId: string, timesheetId: string) {
  const existing = await db.msmeTimesheet.findFirst({
    where: { id: timesheetId, tenantId },
    select: { id: true, billed: true },
  })
  if (!existing) throw new Error(`Timesheet ${timesheetId} not found`)
  if (existing.billed) throw new Error("Cannot delete a billed timesheet")
  return db.msmeTimesheet.delete({ where: { id: timesheetId } })
}

// ─── Bill timesheets (auto-create invoice) ──────────────────────────────────────

export async function billTimesheets(
  tenantId: string,
  input: { timesheetIds: string[]; customerId?: string; paymentMethod?: string },
) {
  if (input.timesheetIds.length === 0) throw new Error("At least one timesheet ID is required")

  // Fetch all unbilled billable timesheets.
  const timesheets = await db.msmeTimesheet.findMany({
    where: {
      id: { in: input.timesheetIds },
      tenantId,
      billable: true,
      billed: false,
    },
  })
  if (timesheets.length === 0) throw new Error("No billable unbilled timesheets found")

  // Compute total.
  let totalAmount = 0
  for (const t of timesheets) {
    const rate = t.billingRatePerHour || 0
    totalAmount += (t.durationMinutes / 60) * rate
  }

  // Generate invoice number.
  const invCount = await db.universalInvoice.count({ where: { tenantId, kind: "invoice" } })
  const fy = new Date().getFullYear()
  const invoiceNumber = `TS/${fy}/${String(invCount + 1).padStart(4, "0")}`

  // Create the invoice.
  const invoice = await db.universalInvoice.create({
    data: {
      tenantId,
      invoiceNumber,
      kind: "invoice",
      customerId: input.customerId || null,
      customerName: "Time-based billing",
      subtotalProducts: totalAmount,
      totalTaxable: totalAmount,
      grandTotal: totalAmount,
      paidAmount: 0,
      balanceDue: totalAmount,
      paymentStatus: "unpaid",
      status: "sent",
      paymentMethod: input.paymentMethod || null,
      items: {
        create: timesheets.map((t) => ({
          tenantId,
          itemType: "service",
          name: `${t.employeeName} — ${t.activityDescription || "Time"} (${t.durationMinutes}min)`,
          quantity: 1,
          unit: "session",
          unitPrice: (t.durationMinutes / 60) * (t.billingRatePerHour || 0),
          taxableAmount: (t.durationMinutes / 60) * (t.billingRatePerHour || 0),
          totalAmount: (t.durationMinutes / 60) * (t.billingRatePerHour || 0),
        })),
      },
    },
  })

  // Mark all timesheets as billed.
  await db.msmeTimesheet.updateMany({
    where: { id: { in: timesheets.map(t => t.id) } },
    data: { billed: true, invoiceId: invoice.id },
  })

  return { invoice, billedCount: timesheets.length, totalAmount }
}

// ─── Project budget consumed ───────────────────────────────────────────────────

export async function getProjectBudgetConsumed(tenantId: string, projectId: string) {
  const project = await db.msmeProject.findFirst({
    where: { id: projectId, tenantId },
    select: { id: true, totalContractValue: true, advanceReceived: true, budgetAlertThresholdPct: true },
  })
  if (!project) throw new Error(`Project ${projectId} not found`)

  // Sum of all billable timesheets × billingRatePerHour.
  const timesheets = await db.msmeTimesheet.findMany({
    where: { tenantId, projectId, billable: true },
    select: { durationMinutes: true, billingRatePerHour: true },
  })
  const consumed = timesheets.reduce(
    (s, t) => s + (t.durationMinutes / 60) * (t.billingRatePerHour || 0),
    0,
  )

  const remaining = project.totalContractValue - project.advanceReceived - consumed
  const pctConsumed = project.totalContractValue > 0
    ? Math.round((consumed / project.totalContractValue) * 100)
    : 0

  return {
    consumed,
    remaining,
    pctConsumed,
    alertThreshold: project.budgetAlertThresholdPct,
    alertTriggered: pctConsumed >= project.budgetAlertThresholdPct,
  }
}

// ─── Employee utilization ───────────────────────────────────────────────────────

export async function getEmployeeUtilization(
  tenantId: string,
  employeeContactId: string,
  startDate: Date,
  endDate: Date,
) {
  const timesheets = await db.msmeTimesheet.findMany({
    where: {
      tenantId, employeeContactId,
      date: { gte: startDate, lte: endDate },
    },
    select: { date: true, durationMinutes: true, billable: true },
  })

  // Group by date.
  const byDate = new Map<string, { billableHours: number; totalHours: number }>()
  for (const t of timesheets) {
    const key = t.date.toISOString().slice(0, 10)
    let e = byDate.get(key)
    if (!e) {
      e = { billableHours: 0, totalHours: 0 }
      byDate.set(key, e)
    }
    const hours = t.durationMinutes / 60
    e.totalHours += hours
    if (t.billable) e.billableHours += hours
  }

  return Array.from(byDate.entries()).map(([date, v]) => ({
    date,
    billableHours: v.billableHours,
    totalHours: v.totalHours,
    utilizationPct: v.totalHours > 0 ? Math.round((v.billableHours / v.totalHours) * 100) : 0,
  }))
}
