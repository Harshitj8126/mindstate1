// service-request-service.ts — MSME service provider workflow (service requests + SLA).
//
// MSME ERP Phase 2.

import { db } from "../db"

export interface ServiceRequestInput {
  serviceId?: string
  contactId?: string
  customerName: string
  customerPhone?: string
  customerEmail?: string
  title: string
  description?: string
  priority?: string
  assignedToContactId?: string
  bookingChannel?: string
  bookingChannelId?: string
  projectId?: string
}

export async function createServiceRequest(tenantId: string, input: ServiceRequestInput) {
  // Generate sequential SR number.
  const count = await db.msmeServiceRequest.count({ where: { tenantId } })
  const serviceRequestId = `SR-${String(count + 1).padStart(5, "0")}`

  // If serviceId provided, compute SLA due dates from service config.
  let slaResponseDueAt: Date | null = null
  let slaResolutionDueAt: Date | null = null
  if (input.serviceId) {
    const service = await db.msmeService.findFirst({
      where: { id: input.serviceId, tenantId },
      select: { slaResponseTimeMins: true, slaResolutionTimeMins: true },
    })
    if (service) {
      const now = new Date()
      slaResponseDueAt = new Date(now.getTime() + service.slaResponseTimeMins * 60 * 1000)
      slaResolutionDueAt = new Date(now.getTime() + service.slaResolutionTimeMins * 60 * 1000)
    }
  }

  const status = input.assignedToContactId ? "assigned" : "open"

  return db.msmeServiceRequest.create({
    data: {
      tenantId,
      serviceRequestId,
      serviceId: input.serviceId || null,
      contactId: input.contactId || null,
      customerName: input.customerName,
      customerPhone: input.customerPhone || null,
      customerEmail: input.customerEmail || null,
      title: input.title,
      description: input.description || null,
      priority: input.priority || "medium",
      status,
      assignedToContactId: input.assignedToContactId || null,
      assignedAt: input.assignedToContactId ? new Date() : null,
      slaResponseDueAt,
      slaResolutionDueAt,
      bookingChannel: input.bookingChannel || "manual",
      bookingChannelId: input.bookingChannelId || null,
      projectId: input.projectId || null,
    },
  })
}

export async function getServiceRequests(
  tenantId: string,
  filter: {
    status?: string; priority?: string; assignedToContactId?: string;
    contactId?: string; projectId?: string;
    startDate?: Date; endDate?: Date;
  } = {},
) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.priority) where.priority = filter.priority
  if (filter.assignedToContactId) where.assignedToContactId = filter.assignedToContactId
  if (filter.contactId) where.contactId = filter.contactId
  if (filter.projectId) where.projectId = filter.projectId
  if (filter.startDate || filter.endDate) {
    where.createdAt = {}
    if (filter.startDate) where.createdAt.gte = filter.startDate
    if (filter.endDate) where.createdAt.lte = filter.endDate
  }
  return db.msmeServiceRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, serviceRequestId: true, title: true, customerName: true,
      priority: true, status: true, assignedToContactId: true,
      slaResponseDueAt: true, slaResolutionDueAt: true,
      slaResponseBreached: true, slaResolutionBreached: true,
      createdAt: true, resolvedAt: true, closedAt: true,
      service: { select: { id: true, name: true } },
      _count: { select: { timesheets: true, deliveries: true } },
    },
  })
}

export async function getServiceRequestDetail(tenantId: string, srId: string) {
  return db.msmeServiceRequest.findFirst({
    where: { id: srId, tenantId },
    include: {
      service: { select: { id: true, name: true, pricingModel: true, defaultPrice: true } },
      timesheets: { orderBy: { date: "desc" }, take: 20 },
      deliveries: { orderBy: { deliveredAt: "desc" }, take: 10 },
    },
  })
}

// ─── Status transitions ─────────────────────────────────────────────────────────

export async function assignServiceRequest(tenantId: string, srId: string, assignedToContactId: string) {
  return db.msmeServiceRequest.update({
    where: { id: srId },
    data: { assignedToContactId, status: "assigned", assignedAt: new Date() },
  })
}

export async function startServiceRequest(tenantId: string, srId: string) {
  return db.msmeServiceRequest.update({
    where: { id: srId, status: { in: ["open", "assigned"] } },
    data: { status: "in_progress" },
  })
}

export async function resolveServiceRequest(tenantId: string, srId: string, resolutionNotes: string) {
  // Check SLA breach.
  const sr = await db.msmeServiceRequest.findFirst({
    where: { id: srId, tenantId },
    select: { slaResolutionDueAt: true },
  })
  if (!sr) throw new Error(`Service request ${srId} not found`)

  const now = new Date()
  const slaBreached = sr.slaResolutionDueAt ? now > sr.slaResolutionDueAt : false

  return db.msmeServiceRequest.update({
    where: { id: srId },
    data: {
      status: "resolved",
      resolutionNotes,
      resolvedAt: now,
      slaResolutionBreached: slaBreached,
    },
  })
}

export async function closeServiceRequest(
  tenantId: string, srId: string,
  customerRating?: number, customerFeedback?: string,
) {
  return db.msmeServiceRequest.update({
    where: { id: srId },
    data: {
      status: "closed",
      closedAt: new Date(),
      customerRating: customerRating || null,
      customerFeedback: customerFeedback || null,
    },
  })
}

export async function reopenServiceRequest(tenantId: string, srId: string, reason?: string) {
  return db.msmeServiceRequest.update({
    where: { id: srId, status: { in: ["resolved", "closed"] } },
    data: { status: "reopened", resolutionNotes: reason || null },
  })
}

export async function holdServiceRequest(tenantId: string, srId: string, reason?: string) {
  return db.msmeServiceRequest.update({
    where: { id: srId, status: { in: ["open", "assigned", "in_progress"] } },
    data: { status: "on_hold", resolutionNotes: reason || null },
  })
}

export async function cancelServiceRequest(tenantId: string, srId: string, reason?: string) {
  return db.msmeServiceRequest.update({
    where: { id: srId },
    data: { status: "cancelled", resolutionNotes: reason || null },
  })
}

// ─── SLA breach detection (cron) ───────────────────────────────────────────────

export async function checkSlaBreaches(tenantId?: string) {
  const where: any = {
    status: { in: ["open", "assigned", "in_progress"] },
    slaResponseDueAt: { lt: new Date() },
  }
  if (tenantId) where.tenantId = tenantId

  // Response SLA breaches.
  const responseBreached = await db.msmeServiceRequest.findMany({ where })
  for (const sr of responseBreached) {
    if (!sr.slaResponseBreached) {
      await db.msmeServiceRequest.update({
        where: { id: sr.id },
        data: { slaResponseBreached: true },
      })
    }
  }

  // Resolution SLA breaches.
  const resWhere: any = {
    status: { in: ["open", "assigned", "in_progress"] },
    slaResolutionDueAt: { lt: new Date() },
  }
  if (tenantId) resWhere.tenantId = tenantId

  const resolutionBreached = await db.msmeServiceRequest.findMany({ where: resWhere })
  for (const sr of resolutionBreached) {
    if (!sr.slaResolutionBreached) {
      await db.msmeServiceRequest.update({
        where: { id: sr.id },
        data: { slaResolutionBreached: true },
      })
    }
  }

  return responseBreached.length + resolutionBreached.length
}

export async function getSlaBreachedRequests(tenantId: string) {
  return db.msmeServiceRequest.findMany({
    where: {
      tenantId,
      OR: [
        { slaResponseBreached: true, status: { in: ["open", "assigned", "in_progress"] } },
        { slaResolutionBreached: true, status: { in: ["open", "assigned", "in_progress"] } },
      ],
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, serviceRequestId: true, title: true, customerName: true,
      priority: true, status: true,
      slaResponseDueAt: true, slaResolutionDueAt: true,
      slaResponseBreached: true, slaResolutionBreached: true,
    },
  })
}
