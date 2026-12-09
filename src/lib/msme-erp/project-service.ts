// project-service.ts — MSME project-based billing with milestones.
//
// MSME ERP Phase 2.

import { db } from "../db"

export interface MilestoneInput {
  name: string
  description?: string
  dueDate?: Date
  paymentPct: number
}

export interface ProjectInput {
  serviceId?: string
  contactId?: string
  customerName: string
  title: string
  scopeDescription?: string
  totalContractValue: number
  advanceReceived?: number
  startDate: Date
  dueDate?: Date
  projectManagerId?: string
  milestones?: MilestoneInput[]
}

export async function createProject(tenantId: string, input: ProjectInput) {
  const count = await db.msmeProject.count({ where: { tenantId } })
  const projectNumber = `PRJ-${String(count + 1).padStart(5, "0")}`

  const budgetRemaining = input.totalContractValue - (input.advanceReceived || 0)

  const project = await db.msmeProject.create({
    data: {
      tenantId,
      projectNumber,
      serviceId: input.serviceId || null,
      contactId: input.contactId || null,
      customerName: input.customerName,
      title: input.title,
      scopeDescription: input.scopeDescription || null,
      totalContractValue: input.totalContractValue,
      advanceReceived: input.advanceReceived || 0,
      startDate: input.startDate,
      dueDate: input.dueDate || null,
      status: "planned",
      projectManagerId: input.projectManagerId || null,
      budgetRemaining,
    },
  })

  // Create milestones if provided.
  if (input.milestones && input.milestones.length > 0) {
    for (let i = 0; i < input.milestones.length; i++) {
      const m = input.milestones[i]
      const paymentAmount = (input.totalContractValue * m.paymentPct) / 100
      await db.msmeProjectMilestone.create({
        data: {
          tenantId,
          projectId: project.id,
          milestoneNumber: i + 1,
          name: m.name,
          description: m.description || null,
          dueDate: m.dueDate || null,
          paymentPct: m.paymentPct,
          paymentAmount,
          status: "pending",
        },
      })
    }
  }

  return project
}

export async function getProjects(
  tenantId: string,
  filter: { status?: string; contactId?: string; projectManagerId?: string; startDate?: Date; endDate?: Date } = {},
) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.contactId) where.contactId = filter.contactId
  if (filter.projectManagerId) where.projectManagerId = filter.projectManagerId
  if (filter.startDate || filter.endDate) {
    where.startDate = {}
    if (filter.startDate) where.startDate.gte = filter.startDate
    if (filter.endDate) where.startDate.lte = filter.endDate
  }
  return db.msmeProject.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, projectNumber: true, title: true, customerName: true,
      totalContractValue: true, advanceReceived: true, status: true,
      startDate: true, dueDate: true, budgetConsumed: true, budgetRemaining: true,
      _count: { select: { milestones: true, timesheets: true } },
    },
  })
}

export async function getProjectDetail(tenantId: string, projectId: string) {
  return db.msmeProject.findFirst({
    where: { id: projectId, tenantId },
    include: {
      milestones: { orderBy: { milestoneNumber: "asc" } },
      timesheets: { orderBy: { date: "desc" }, take: 20 },
      service: { select: { id: true, name: true, pricingModel: true } },
    },
  })
}

export async function updateProject(
  tenantId: string,
  projectId: string,
  patch: Partial<ProjectInput> & { status?: string },
) {
  const existing = await db.msmeProject.findFirst({
    where: { id: projectId, tenantId },
    select: { id: true, totalContractValue: true, advanceReceived: true },
  })
  if (!existing) throw new Error(`Project ${projectId} not found`)

  const totalContractValue = patch.totalContractValue ?? existing.totalContractValue
  const advanceReceived = patch.advanceReceived ?? existing.advanceReceived
  const budgetRemaining = totalContractValue - advanceReceived

  // If totalContractValue changes, re-compute milestone paymentAmounts.
  if (patch.totalContractValue !== undefined) {
    const milestones = await db.msmeProjectMilestone.findMany({
      where: { projectId, tenantId },
      select: { id: true, paymentPct: true },
    })
    for (const m of milestones) {
      const paymentAmount = (totalContractValue * m.paymentPct) / 100
      await db.msmeProjectMilestone.update({
        where: { id: m.id },
        data: { paymentAmount },
      })
    }
  }

  return db.msmeProject.update({
    where: { id: projectId },
    data: {
      ...(patch.title ? { title: patch.title } : {}),
      ...(patch.scopeDescription !== undefined ? { scopeDescription: patch.scopeDescription } : {}),
      ...(patch.totalContractValue !== undefined ? { totalContractValue } : {}),
      ...(patch.advanceReceived !== undefined ? { advanceReceived } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.projectManagerId !== undefined ? { projectManagerId: patch.projectManagerId } : {}),
      budgetRemaining,
    },
  })
}

// ─── Milestone ───────────────────────────────────────────────────────────────────

export async function addMilestone(
  tenantId: string,
  projectId: string,
  input: MilestoneInput,
) {
  const project = await db.msmeProject.findFirst({
    where: { id: projectId, tenantId },
    select: { id: true, totalContractValue: true },
  })
  if (!project) throw new Error(`Project ${projectId} not found`)

  const count = await db.msmeProjectMilestone.count({ where: { projectId } })
  const paymentAmount = (project.totalContractValue * input.paymentPct) / 100

  return db.msmeProjectMilestone.create({
    data: {
      tenantId,
      projectId,
      milestoneNumber: count + 1,
      name: input.name,
      description: input.description || null,
      dueDate: input.dueDate || null,
      paymentPct: input.paymentPct,
      paymentAmount,
      status: "pending",
    },
  })
}

export async function completeMilestone(tenantId: string, milestoneId: string) {
  const milestone = await db.msmeProjectMilestone.findFirst({
    where: { id: milestoneId, tenantId },
    select: { id: true, status: true, paymentAmount: true, projectId: true },
  })
  if (!milestone) throw new Error(`Milestone ${milestoneId} not found`)
  if (milestone.status === "completed") throw new Error("Already completed")

  // Generate invoice number.
  const invCount = await db.universalInvoice.count({ where: { tenantId, kind: "invoice" } })
  const fy = new Date().getFullYear()
  const invoiceNumber = `MS/${fy}/${String(invCount + 1).padStart(4, "0")}`

  // Create invoice for the milestone paymentAmount.
  const invoice = await db.universalInvoice.create({
    data: {
      tenantId,
      invoiceNumber,
      kind: "invoice",
      customerName: "Milestone billing",
      subtotalProducts: milestone.paymentAmount,
      totalTaxable: milestone.paymentAmount,
      grandTotal: milestone.paymentAmount,
      paidAmount: 0,
      balanceDue: milestone.paymentAmount,
      paymentStatus: "unpaid",
      status: "sent",
      items: {
        create: [{
          tenantId,
          itemType: "service",
          name: `Milestone payment`,
          quantity: 1,
          unit: "milestone",
          unitPrice: milestone.paymentAmount,
          taxableAmount: milestone.paymentAmount,
          totalAmount: milestone.paymentAmount,
        }],
      },
    },
  })

  return db.msmeProjectMilestone.update({
    where: { id: milestoneId },
    data: { status: "completed", completedAt: new Date(), invoiceId: invoice.id },
  })
}

// ─── Close project ───────────────────────────────────────────────────────────────

export async function closeProject(tenantId: string, projectId: string) {
  const pendingMilestones = await db.msmeProjectMilestone.count({
    where: { projectId, tenantId, status: "pending" },
  })
  if (pendingMilestones > 0) {
    throw new Error(`Cannot close a project with ${pendingMilestones} pending milestone(s)`)
  }

  return db.msmeProject.update({
    where: { id: projectId },
    data: { status: "completed", actualCloseDate: new Date() },
  })
}

// ─── Budget alerts (cron) ────────────────────────────────────────────────────────

export async function checkBudgetAlerts(tenantId?: string) {
  const where: any = { status: "in_progress", budgetAlertSentAt: null }
  if (tenantId) where.tenantId = tenantId

  const projects = await db.msmeProject.findMany({ where })
  let alertCount = 0

  for (const project of projects) {
    // Compute consumed from billable timesheets.
    const timesheets = await db.msmeTimesheet.findMany({
      where: { tenantId: project.tenantId, projectId: project.id, billable: true },
      select: { durationMinutes: true, billingRatePerHour: true },
    })
    const consumed = timesheets.reduce(
      (s, t) => s + (t.durationMinutes / 60) * (t.billingRatePerHour || 0),
      0,
    )
    const pctConsumed = project.totalContractValue > 0
      ? (consumed / project.totalContractValue) * 100
      : 0

    if (pctConsumed >= project.budgetAlertThresholdPct) {
      await db.msmeProject.update({
        where: { id: project.id },
        data: { budgetConsumed: consumed, budgetAlertSentAt: new Date() },
      })
      alertCount++
    }
  }

  return alertCount
}
