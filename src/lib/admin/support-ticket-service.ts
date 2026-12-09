// src/lib/admin/support-ticket-service.ts
// Admin Panel Phase 2 — Support ticketing service.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

const PRIORITY_SLA: Record<string, { responseMins: number; resolveMins: number }> = {
  urgent: { responseMins: 15, resolveMins: 240 },
  high: { responseMins: 60, resolveMins: 1440 },
  medium: { responseMins: 240, resolveMins: 4320 },
  low: { responseMins: 1440, resolveMins: 10080 },
}

const URGENT_KEYWORDS = ["down", "refund now", "urgent", "emergency", "not working"]
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  billing: ["payment", "refund", "invoice", "charge", "subscription", "plan"],
  technical: ["error", "bug", "crash", "not working", "500", "404", "timeout"],
  onboarding: ["setup", "getting started", "how to", "configure", "install"],
  feature_request: ["feature", "request", "wish", "would be nice", "suggestion"],
  complaint: ["terrible", "worst", "angry", "unacceptable", "complaint"],
}

function classifyPriority(subject: string, body: string): string {
  const text = (subject + " " + body).toLowerCase()
  for (const kw of URGENT_KEYWORDS) if (text.includes(kw)) return "urgent"
  if (text.includes("broken") || text.includes("error")) return "high"
  if (text.includes("question") || text.includes("how to")) return "low"
  return "medium"
}

function classifyCategory(subject: string, body: string): string {
  const text = (subject + " " + body).toLowerCase()
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const kw of keywords) if (text.includes(kw)) return cat
  }
  return "other"
}

export async function createTicket(
  params: {
    tenantId: string
    subject: string
    body: string
    category?: string
    priority?: string
    source?: string
    tagsJson?: string
    // Phase 4 — optional link to a MarketplaceOrder for order-related tickets
    marketplaceOrderId?: string
  },
  adminCtx?: { adminUserId: string; ip?: string; userAgent?: string },
): Promise<any> {
  const priority = params.priority || classifyPriority(params.subject, params.body)
  const category = params.category || classifyCategory(params.subject, params.body)
  const sla = PRIORITY_SLA[priority] || PRIORITY_SLA.medium
  const now = new Date()

  // Auto-assign via round-robin
  let assignedToId: string | null = null
  const availableAgents = await db.adminUser.findMany({
    where: { role: { in: ["support_agent", "admin"] }, isActive: true },
    select: { id: true },
  })
  if (availableAgents.length > 0) {
    // Find agent with fewest open tickets
    const agentCounts = await Promise.all(
      availableAgents.map(async (a) => ({
        ...a,
        count: await db.supportTicket.count({ where: { assignedToId: a.id, status: { in: ["new", "open", "pending"] } } }),
      })),
    )
    assignedToId = agentCounts.sort((a, b) => a.count - b.count)[0].id
  }

  const ticket = await db.supportTicket.create({
    data: {
      tenantId: params.tenantId,
      subject: params.subject,
      body: params.body,
      category,
      priority,
      status: "new",
      assignedToId,
      slaResponseBy: new Date(now.getTime() + sla.responseMins * 60 * 1000),
      slaResolveBy: new Date(now.getTime() + sla.resolveMins * 60 * 1000),
      source: params.source || "in_app",
      tagsJson: params.tagsJson || null,
      marketplaceOrderId: params.marketplaceOrderId || null,
    },
  })

  if (adminCtx) {
    await writeAdminAuditLog({
      adminUserId: adminCtx.adminUserId,
      actionType: "ticket_create",
      targetType: "support_ticket",
      targetId: ticket.id,
      reason: `Created ticket: ${params.subject}`,
      ip: adminCtx.ip,
      userAgent: adminCtx.userAgent,
    })
  }

  return ticket
}

// ─── createTicketFromOrder ───────────────────────────────────────────────────
// Convenience wrapper — creates a support ticket linked to a MarketplaceOrder.
// The order's tenant is used (so the ticket goes to the right merchant's
// support queue). The adminUserId is the admin who's filing on behalf of the
// consumer / investigating the order.
export async function createTicketFromOrder(
  adminUserId: string,
  orderId: string,
  subject: string,
  body: string,
  category: string,
): Promise<any> {
  const order = await db.marketplaceOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new Error("Order not found")
  return createTicket(
    {
      tenantId: order.tenantId,
      subject,
      body,
      category,
      marketplaceOrderId: orderId,
    },
    { adminUserId },
  )
}

export async function addMessage(
  ticketId: string,
  params: { fromAdminId?: string; fromTenantUserId?: string; body: string; attachmentsJson?: string; isInternal?: boolean },
  adminCtx?: { adminUserId: string; ip?: string; userAgent?: string },
): Promise<any> {
  const message = await db.supportTicketMessage.create({
    data: {
      ticketId,
      fromAdminId: params.fromAdminId || null,
      fromTenantUserId: params.fromTenantUserId || null,
      body: params.body,
      attachmentsJson: params.attachmentsJson || null,
      isInternal: params.isInternal || false,
    },
  })

  // If first admin message, set firstResponseAt
  if (params.fromAdminId) {
    const ticket = await db.supportTicket.findUnique({ where: { id: ticketId } })
    if (ticket && !ticket.firstResponseAt) {
      await db.supportTicket.update({ where: { id: ticketId }, data: { firstResponseAt: new Date(), status: "open" } })
    }
  }

  if (adminCtx) {
    await writeAdminAuditLog({
      adminUserId: adminCtx.adminUserId,
      actionType: "ticket_message",
      targetType: "support_ticket",
      targetId: ticketId,
      reason: `Message on ticket ${ticketId}`,
      ip: adminCtx.ip,
      userAgent: adminCtx.userAgent,
    })
  }

  return message
}

export async function assignTicket(ticketId: string, assignedToId: string, adminCtx?: any): Promise<any> {
  const ticket = await db.supportTicket.update({
    where: { id: ticketId },
    data: { assignedToId, status: "open" },
  })
  if (adminCtx) {
    await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "ticket_assign", targetType: "support_ticket", targetId: ticketId, reason: `Assigned to ${assignedToId}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  }
  return ticket
}

export async function resolveTicket(ticketId: string, adminCtx?: any): Promise<any> {
  const ticket = await db.supportTicket.update({
    where: { id: ticketId },
    data: { status: "resolved", resolvedAt: new Date() },
  })
  if (adminCtx) {
    await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "ticket_resolve", targetType: "support_ticket", targetId: ticketId, reason: "Ticket resolved", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  }
  // Create CSAT notification for the tenant
  await db.adminNotification.create({
    data: {
      adminUserId: "system",
      type: "ticket",
      title: `CSAT Survey for ticket: ${ticketId}`,
      body: `Please rate your support experience for ticket: ${ticketId}`,
      actionUrl: `/api/v1/public/csat?ticketId=${ticketId}`,
    },
  }).catch(() => {})
  return ticket
}

export async function escalateTicket(ticketId: string, adminCtx?: any): Promise<any> {
  const ticket = await db.supportTicket.update({
    where: { id: ticketId },
    data: { status: "pending" },
  })
  if (adminCtx) {
    await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "ticket_escalate", targetType: "support_ticket", targetId: ticketId, reason: "Escalated to engineering", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  }
  // Send Slack message to #engineering (if SLACK_WEBHOOK_URL configured)
  const slackWebhook = process.env.SLACK_WEBHOOK_URL
  if (slackWebhook) {
    try {
      await fetch(slackWebhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `🚨 Ticket escalated: ${ticketId} — ${ticket.subject}` }),
      })
    } catch (e) { console.error("[support] Slack webhook failed:", e) }
  }
  return ticket
}

export async function slaCheck(): Promise<{ breached: any[] }> {
  const now = new Date()
  const breached = await db.supportTicket.findMany({
    where: {
      status: { in: ["new", "open", "pending"] },
      OR: [
        { slaResponseBy: { lt: now }, firstResponseAt: null },
        { slaResolveBy: { lt: now }, resolvedAt: null },
      ],
    },
  })
  for (const t of breached) {
    await db.systemAlert.create({
      data: {
        alertType: "sla_breach",
        severity: t.priority === "urgent" ? "critical" : "warning",
        title: `SLA breached on ticket: ${t.subject}`,
        body: `Ticket ${t.id} for tenant ${t.tenantId} has breached SLA (priority: ${t.priority})`,
        metadata: JSON.stringify({ ticketId: t.id, tenantId: t.tenantId }),
      },
    })
  }
  return { breached }
}

export async function listTickets(filters: { status?: string; priority?: string; category?: string; assignedToId?: string; slaBreached?: boolean }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.status) where.status = filters.status
  if (filters.priority) where.priority = filters.priority
  if (filters.category) where.category = filters.category
  if (filters.assignedToId) where.assignedToId = filters.assignedToId
  if (filters.slaBreached) {
    where.OR = [
      { slaResponseBy: { lt: new Date() }, firstResponseAt: null },
      { slaResolveBy: { lt: new Date() }, resolvedAt: null },
    ]
  }
  const [rows, total] = await Promise.all([
    db.supportTicket.findMany({ where, include: { assignedTo: { select: { name: true, email: true } }, messages: { take: 1, orderBy: { createdAt: "desc" } } }, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.supportTicket.count({ where }),
  ])
  return { rows, total }
}

export async function getTicketDetail(ticketId: string): Promise<any> {
  const ticket = await db.supportTicket.findUnique({
    where: { id: ticketId },
    include: {
      assignedTo: { select: { id: true, name: true, email: true } },
      messages: { orderBy: { createdAt: "asc" } },
    },
  })
  if (!ticket) return null
  // If the ticket is linked to a MarketplaceOrder, include a snapshot of the
  // order so the admin dashboard can show "this ticket is about order #XYZ"
  // without an extra round-trip from the client.
  let linkedOrder: any = null
  if (ticket.marketplaceOrderId) {
    linkedOrder = await db.marketplaceOrder.findUnique({
      where: { id: ticket.marketplaceOrderId },
      select: {
        id: true,
        orderNumber: true,
        tenantId: true,
        orderState: true,
        paymentStatus: true,
        grandTotalPaise: true,
        placedAt: true,
      },
    })
  }
  return { ...ticket, linkedOrder }
}

export async function ticketAnalytics(filters: { fromDate: Date; toDate: Date; category?: string; assignedToId?: string }): Promise<any> {
  const where: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate } }
  if (filters.category) where.category = filters.category
  if (filters.assignedToId) where.assignedToId = filters.assignedToId

  const [total, resolved, avgResponseTime, avgResolveTime, csatScores, byCategory, byPriority, bySource] = await Promise.all([
    db.supportTicket.count({ where }),
    db.supportTicket.count({ where: { ...where, status: "resolved" } }),
    0, // removed empty aggregate — avg response time computed manually below
    db.supportTicket.count({ where: { ...where, csatScore: { not: null } } }),
    db.supportTicket.groupBy({ by: ["category"], where, _count: true }),
    db.supportTicket.groupBy({ by: ["priority"], where, _count: true }),
    db.supportTicket.groupBy({ by: ["source"], where, _count: true }),
  ])

  // Compute avg response + resolution times manually
  const resolvedTickets = await db.supportTicket.findMany({ where: { ...where, resolvedAt: { not: null }, firstResponseAt: { not: null } }, select: { createdAt: true, firstResponseAt: true, resolvedAt: true } })
  const responseTimes = resolvedTickets.map(t => (t.firstResponseAt!.getTime() - t.createdAt.getTime()) / 60000)
  const resolveTimes = resolvedTickets.map(t => (t.resolvedAt!.getTime() - t.createdAt.getTime()) / 60000)
  const avgResponse = responseTimes.length > 0 ? responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length : 0
  const avgResolve = resolveTimes.length > 0 ? resolveTimes.reduce((a, b) => a + b, 0) / resolveTimes.length : 0

  const csatTickets = await db.supportTicket.findMany({ where: { ...where, csatScore: { not: null } }, select: { csatScore: true } })
  const csat = csatTickets.length > 0 ? csatTickets.reduce((a, t) => a + (t.csatScore || 0), 0) / csatTickets.length : 0

  return {
    totalTickets: total,
    resolvedTickets: resolved,
    avgResponseTimeMin: Math.round(avgResponse),
    avgResolutionTimeMin: Math.round(avgResolve),
    csat: Math.round(csat * 10) / 10,
    byCategory,
    byPriority,
    bySource,
  }
}

export async function getCannedResponses(filters: { category?: string; search?: string }): Promise<any[]> {
  const where: any = {}
  if (filters.category) where.category = filters.category
  if (filters.search) {
    where.OR = [{ title: { contains: filters.search } }, { body: { contains: filters.search } }]
  }
  return db.cannedResponse.findMany({ where, orderBy: { title: "asc" } })
}

export async function createCannedResponse(params: { title: string; body: string; category: string }, adminCtx?: any): Promise<any> {
  const response = await db.cannedResponse.create({ data: { ...params, createdById: adminCtx?.adminUserId } })
  if (adminCtx) {
    await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "canned_response_edit", targetType: "canned_response", targetId: response.id, reason: `Created canned response: ${params.title}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  }
  return response
}
