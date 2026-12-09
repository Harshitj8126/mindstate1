// service-request-service.ts — Service request lifecycle + technician assignment.
//
// Electronics ERP Phase 1.
//
// A service request is the central record of an after-sales service job —
// warranty claim, AMC visit, paid repair, or installation. Lifecycle:
//
//   pending → assigned → accepted → en_route → in_progress → completed
//                              ↘ re_assigned (with reassignedFromId)
//
// Each assignment carries an SLA deadline. `checkSlaBreaches` walks open
// assignments and flags ones past their deadline.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ServiceRequestInput {
  saleId?: string | null
  customerName: string
  customerPhone: string
  productBrand?: string
  productModel?: string
  serialNumber?: string | null
  issueDescription: string
  serviceType?: string // repair|installation|warranty_claim|amc_service|general
  priority?: string // low|normal|high|urgent
  issueCategory?: string | null
  slaResponseTimeMins?: number
  slaResolutionTimeMins?: number
  notes?: string | null
  createdBy?: string | null
}

export interface ServiceRequestListFilter {
  status?: string
  priority?: string
  serviceType?: string
  customerPhone?: string
  technicianId?: string
  warrantyClaim?: boolean
  isAmcService?: boolean
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface ScheduleVisitInput {
  assignmentId: string
  scheduledAt: Date
  notes?: string
}

// ─── createServiceRequest ─────────────────────────────────────────────────────

export async function createServiceRequest(
  tenantId: string,
  input: ServiceRequestInput,
) {
  // Auto-fill product brand/model + serialNumber from linked sale.
  let productBrand = input.productBrand
  let productModel = input.productModel
  let serialNumber = input.serialNumber ?? null
  let isWarrantyClaim = false
  let isAmcService = false

  if (input.saleId) {
    const sale = await db.elecSale.findFirst({
      where: { id: input.saleId, tenantId },
      include: {
        product: { select: { brand: true, model: true } },
        amcContract: { select: { id: true, contractEndDate: true, status: true } },
      },
    })
    if (!sale) throw new Error(`Sale ${input.saleId} not found`)
    if (!productBrand) productBrand = sale.product?.brand
    if (!productModel) productModel = sale.product?.model
    if (!serialNumber) serialNumber = sale.serialNumber

    const now = new Date()
    if (sale.warrantyEndDate && sale.warrantyEndDate > now) {
      isWarrantyClaim = true
    }
    if (sale.amcContract && sale.amcContract.contractEndDate > now && sale.amcContract.status === "active") {
      isAmcService = true
    }
  }

  const slaResponseTimeMins = input.slaResponseTimeMins ?? 240
  const slaResolutionTimeMins = input.slaResolutionTimeMins ?? 1440
  const slaDeadline = new Date(Date.now() + slaResolutionTimeMins * 60 * 1000)

  return db.elecServiceRequest.create({
    data: {
      tenantId,
      saleId: input.saleId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      productBrand: productBrand || "Unknown",
      productModel: productModel || "Unknown",
      serialNumber,
      issueDescription: input.issueDescription,
      serviceType: input.serviceType || "repair",
      status: "pending",
      priority: input.priority || "normal",
      issueCategory: input.issueCategory ?? null,
      slaResponseTimeMins,
      slaResolutionTimeMins,
      slaDeadline,
      slaBreached: false,
      isWarrantyClaim,
      isAmcService,
      warrantyClaim: isWarrantyClaim,
      notes: input.notes ?? null,
    },
  })
}

// ─── getServiceRequests ──────────────────────────────────────────────────────

export async function getServiceRequests(
  tenantId: string,
  filter: ServiceRequestListFilter,
): Promise<{ requests: any[]; total: number; page: number; pageSize: number }> {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.priority) where.priority = filter.priority
  if (filter.serviceType) where.serviceType = filter.serviceType
  if (filter.customerPhone) where.customerPhone = filter.customerPhone
  if (filter.technicianId) where.technicianId = filter.technicianId
  if (filter.warrantyClaim !== undefined) where.isWarrantyClaim = filter.warrantyClaim
  if (filter.isAmcService !== undefined) where.isAmcService = filter.isAmcService
  if (filter.dateRange) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const [requests, total] = await Promise.all([
    db.elecServiceRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        sale: { select: { id: true, invoiceNumber: true, customerName: true } },
        technician: { select: { id: true, name: true, phone: true } },
        assignments: {
          take: 1,
          orderBy: { assignedAt: "desc" },
          select: {
            id: true, status: true, assignedAt: true, acceptedAt: true,
            arrivedAt: true, completedAt: true, slaBreached: true,
          },
        },
      },
    }),
    db.elecServiceRequest.count({ where }),
  ])

  return { requests, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── Assignment lifecycle ──────────────────────────────────────────────────────

export async function assignTechnician(
  tenantId: string,
  requestId: string,
  technicianId: string,
  assignedBy?: string,
) {
  const req = await db.elecServiceRequest.findFirst({
    where: { id: requestId, tenantId },
    select: { id: true, status: true, slaResolutionTimeMins: true },
  })
  if (!req) throw new Error(`Service request ${requestId} not found`)

  const tech = await db.elecTechnician.findFirst({
    where: { id: technicianId, tenantId, isActive: true },
    select: { id: true, totalJobsOpen: true },
  })
  if (!tech) throw new Error(`Technician ${technicianId} not found or inactive`)

  return db.$transaction(async (tx) => {
    const slaDeadline = new Date(Date.now() + (req.slaResolutionTimeMins || 1440) * 60 * 1000)
    const assignment = await tx.elecServiceAssignment.create({
      data: {
        tenantId,
        serviceRequestId: requestId,
        technicianId,
        assignedBy: assignedBy ?? null,
        assignedAt: new Date(),
        status: "assigned",
        slaDeadline,
        slaBreached: false,
      },
    })

    await tx.elecServiceRequest.update({
      where: { id: requestId },
      data: {
        status: "assigned",
        technicianId,
      },
    })

    await tx.elecTechnician.update({
      where: { id: technicianId },
      data: { totalJobsOpen: (tech.totalJobsOpen || 0) + 1 },
    })

    return assignment
  })
}

export async function reassignTechnician(
  tenantId: string,
  requestId: string,
  newTechnicianId: string,
  reassignedBy?: string,
) {
  const req = await db.elecServiceRequest.findFirst({
    where: { id: requestId, tenantId },
    include: {
      assignments: {
        where: { status: { in: ["assigned", "accepted", "en_route"] } },
        take: 1,
        orderBy: { assignedAt: "desc" },
      },
    },
  })
  if (!req) throw new Error(`Service request ${requestId} not found`)

  const newTech = await db.elecTechnician.findFirst({
    where: { id: newTechnicianId, tenantId, isActive: true },
    select: { id: true, totalJobsOpen: true },
  })
  if (!newTech) throw new Error(`Technician ${newTechnicianId} not found or inactive`)

  const oldAssignment = req.assignments[0]

  return db.$transaction(async (tx) => {
    // Mark old assignment as reassigned.
    if (oldAssignment) {
      await tx.elecServiceAssignment.update({
        where: { id: oldAssignment.id },
        data: { status: "re_assigned" },
      })
      // Decrement old tech's open count.
      if (req.technicianId) {
        const oldTech = await tx.elecTechnician.findUnique({
          where: { id: req.technicianId },
          select: { totalJobsOpen: true },
        })
        if (oldTech) {
          await tx.elecTechnician.update({
            where: { id: req.technicianId },
            data: { totalJobsOpen: Math.max(0, (oldTech.totalJobsOpen || 0) - 1) },
          })
        }
      }
    }

    const slaDeadline = new Date(Date.now() + (req.slaResolutionTimeMins || 1440) * 60 * 1000)
    const newAssignment = await tx.elecServiceAssignment.create({
      data: {
        tenantId,
        serviceRequestId: requestId,
        technicianId: newTechnicianId,
        assignedBy: reassignedBy ?? null,
        assignedAt: new Date(),
        status: "assigned",
        slaDeadline,
        slaBreached: false,
        reassignedFrom: oldAssignment?.id ?? null,
      },
    })

    await tx.elecServiceRequest.update({
      where: { id: requestId },
      data: {
        status: "assigned",
        technicianId: newTechnicianId,
      },
    })

    await tx.elecTechnician.update({
      where: { id: newTechnicianId },
      data: { totalJobsOpen: (newTech.totalJobsOpen || 0) + 1 },
    })

    return newAssignment
  })
}

export async function acceptAssignment(tenantId: string, assignmentId: string) {
  const assignment = await db.elecServiceAssignment.findFirst({
    where: { id: assignmentId, tenantId },
    select: { id: true, status: true, serviceRequestId: true },
  })
  if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)
  if (assignment.status !== "assigned") {
    throw new Error(`Cannot accept assignment in ${assignment.status} state`)
  }

  return db.$transaction(async (tx) => {
    const updated = await tx.elecServiceAssignment.update({
      where: { id: assignmentId },
      data: { status: "accepted", acceptedAt: new Date() },
    })
    await tx.elecServiceRequest.update({
      where: { id: assignment.serviceRequestId },
      data: { status: "diagnosed" },
    })
    return updated
  })
}

export async function arriveAtSite(
  tenantId: string,
  assignmentId: string,
  arrivedAt: Date = new Date(),
) {
  const assignment = await db.elecServiceAssignment.findFirst({
    where: { id: assignmentId, tenantId },
    select: { id: true, status: true, serviceRequestId: true },
  })
  if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)

  return db.$transaction(async (tx) => {
    const updated = await tx.elecServiceAssignment.update({
      where: { id: assignmentId },
      data: { status: "en_route", arrivedAt },
    })
    await tx.elecServiceRequest.update({
      where: { id: assignment.serviceRequestId },
      data: { status: "in_progress" },
    })
    return updated
  })
}

export async function completeService(
  tenantId: string,
  assignmentId: string,
  input: {
    diagnosisText?: string
    partsUsedJson?: string
    labourCharges?: number
    travelCharges?: number
    totalCost?: number
    photosJson?: string
    customerRating?: number
    customerFeedback?: string
    partsUsed?: any
  },
) {
  const assignment = await db.elecServiceAssignment.findFirst({
    where: { id: assignmentId, tenantId },
    include: { serviceRequest: { select: { id: true, technicianId: true } } },
  })
  if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)

  return db.$transaction(async (tx) => {
    const completedAt = new Date()
    const updated = await tx.elecServiceAssignment.update({
      where: { id: assignmentId },
      data: { status: "completed", completedAt },
    })

    await tx.elecServiceVisit.create({
      data: {
        tenantId,
        serviceRequestId: assignment.serviceRequestId,
        assignmentId,
        visitNumber: 1,
        scheduledAt: assignment.assignedAt,
        arrivedAt: assignment.arrivedAt,
        startedAt: assignment.acceptedAt,
        completedAt,
        diagnosisText: input.diagnosisText ?? null,
        partsUsedJson: input.partsUsedJson ?? (input.partsUsed ? JSON.stringify(input.partsUsed) : null),
        labourCharges: input.labourCharges ?? null,
        travelCharges: input.travelCharges ?? null,
        totalCost: input.totalCost ?? null,
        photosJson: input.photosJson ?? null,
        customerRating: input.customerRating ?? null,
        customerFeedback: input.customerFeedback ?? null,
        status: "completed",
      },
    })

    await tx.elecServiceRequest.update({
      where: { id: assignment.serviceRequestId },
      data: {
        status: "completed",
        completedDate: completedAt,
        visitCount: { increment: 1 },
        lastVisitAt: completedAt,
        customerRating: input.customerRating ?? null,
        customerFeedback: input.customerFeedback ?? null,
        partsUsedJson: input.partsUsedJson ?? null,
        labourCharges: input.labourCharges ?? null,
        travelCharges: input.travelCharges ?? null,
        totalCost: input.totalCost ?? null,
      },
    })

    // Bump technician's completed count + dec open count.
    if (assignment.serviceRequest.technicianId) {
      const tech = await tx.elecTechnician.findUnique({
        where: { id: assignment.serviceRequest.technicianId },
        select: { totalJobsCompleted: true, totalJobsOpen: true, rating: true, ratingCount: true },
      })
      if (tech) {
        const newCompleted = (tech.totalJobsCompleted || 0) + 1
        const newOpen = Math.max(0, (tech.totalJobsOpen || 0) - 1)
        const ratingPatch: any = {
          totalJobsCompleted: newCompleted,
          totalJobsOpen: newOpen,
        }
        if (input.customerRating) {
          const newCount = (tech.ratingCount || 0) + 1
          const newAvg = ((tech.rating || 0) * (tech.ratingCount || 0) + input.customerRating) / newCount
          ratingPatch.rating = Math.round(newAvg * 100) / 100
          ratingPatch.ratingCount = newCount
        }
        await tx.elecTechnician.update({
          where: { id: assignment.serviceRequest.technicianId },
          data: ratingPatch,
        })
      }
    }

    return updated
  })
}

// ─── Scheduling + visit update ──────────────────────────────────────────────────

export async function scheduleVisit(
  tenantId: string,
  assignmentId: string,
  scheduledAt: Date,
  notes?: string,
) {
  const assignment = await db.elecServiceAssignment.findFirst({
    where: { id: assignmentId, tenantId },
    select: { id: true, serviceRequestId: true, status: true },
  })
  if (!assignment) throw new Error(`Assignment ${assignmentId} not found`)

  return db.$transaction(async (tx) => {
    const visit = await tx.elecServiceVisit.create({
      data: {
        tenantId,
        serviceRequestId: assignment.serviceRequestId,
        assignmentId,
        visitNumber: 1, // Phase 1: single-visit per assignment; Phase 2 will increment.
        scheduledAt,
        status: "scheduled",
        notes: notes ?? null,
      },
    })
    await tx.elecServiceRequest.update({
      where: { id: assignment.serviceRequestId },
      data: {
        status: assignment.status === "assigned" ? "assigned" : assignment.status,
        scheduledDate: scheduledAt,
      },
    })
    return visit
  })
}

export async function updateVisit(
  tenantId: string,
  visitId: string,
  patch: Partial<{
    arrivedAt: Date
    startedAt: Date
    completedAt: Date
    diagnosisText: string
    partsUsedJson: string
    labourCharges: number
    travelCharges: number
    totalCost: number
    photosJson: string
    customerSignatureUrl: string
    customerRating: number
    customerFeedback: string
    status: string
    notes: string
  }>,
) {
  const visit = await db.elecServiceVisit.findFirst({
    where: { id: visitId, tenantId },
    select: { id: true },
  })
  if (!visit) throw new Error(`Visit ${visitId} not found`)
  return db.elecServiceVisit.update({ where: { id: visitId }, data: patch })
}

// ─── SLA breach check ──────────────────────────────────────────────────────────

export async function checkSlaBreaches(
  tenantId: string,
): Promise<{ breached: any[]; flagged: number }> {
  const now = new Date()
  const open = await db.elecServiceAssignment.findMany({
    where: {
      tenantId,
      status: { in: ["assigned", "accepted", "en_route"] },
      slaDeadline: { lt: now },
      slaBreached: false,
    },
    include: {
      serviceRequest: { select: { id: true, customerName: true, customerPhone: true } },
    },
  })

  if (open.length === 0) return { breached: [], flagged: 0 }

  await db.elecServiceAssignment.updateMany({
    where: { id: { in: open.map((a) => a.id) } },
    data: { slaBreached: true },
  })

  await db.elecServiceRequest.updateMany({
    where: { id: { in: open.map((a) => a.serviceRequest.id) } },
    data: { slaBreached: true },
  })

  return { breached: open, flagged: open.length }
}
