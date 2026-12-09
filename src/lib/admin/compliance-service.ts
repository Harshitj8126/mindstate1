// src/lib/admin/compliance-service.ts
// Admin Panel Phase 2 — Compliance + DPDP/Privacy.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"
import { enforceRetentionPolicy } from "./audit-log-service"

export async function listDsars(filters: { status?: string; type?: string; dueByFrom?: Date; dueByTo?: Date }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  // Use the existing CustomerDataRequest model if it exists, or DataExportRequest + DataDeletionRequest
  const where: any = {}
  if (filters.status) where.status = filters.status
  const [exports, deletions] = await Promise.all([
    db.dataExportRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.dataDeletionRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
  ])
  // Merge into a single list
  const rows = [
    ...exports.map((e) => ({ ...e, type: "export", dueBy: new Date(e.createdAt.getTime() + 30 * 24 * 60 * 60 * 1000) })),
    ...deletions.map((d) => ({ ...d, type: "deletion", dueBy: d.graceEndsAt || new Date(d.createdAt.getTime() + 30 * 24 * 60 * 60 * 1000) })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  return { rows, total: rows.length }
}

export async function processExport(adminCtx: any, tenantId: string): Promise<{ downloadUrl: string; expiresAt: Date }> {
  // Gather tenant data from key models
  const [users, tenant, channels, documents, conversations, invoices, payments, subscriptions, aiProposals, analyticsEvents] = await Promise.all([
    db.user.findMany({ where: { tenantId } }).catch(() => []),
    db.tenant.findUnique({ where: { id: tenantId } }).catch(() => null),
    db.connectedChannel.findMany({ where: { tenantId } }).catch(() => []),
    db.knowledgeDocument.findMany({ where: { tenantId } }).catch(() => []),
    db.conversation.findMany({ where: { tenantId } }).catch(() => []),
    db.universalInvoice.findMany({ where: { tenantId } }).catch(() => []),
    db.universalPayment.findMany({ where: { tenantId } }).catch(() => []),
    db.subscription.findMany({ where: { tenantId } }).catch(() => []),
    db.aiActionProposal.findMany({ where: { tenantId } }).catch(() => []),
    db.analyticsEvent.findMany({ where: { tenantId }, take: 1000 }).catch(() => []),
  ])

  const data = {
    tenant, users, channels, documents, conversations, invoices, payments, subscriptions, aiProposals, analyticsEvents,
    exportedAt: new Date().toISOString(),
  }
  const jsonStr = JSON.stringify(data, null, 2)
  const downloadUrl = `data:application/json;charset=utf-8,${encodeURIComponent(jsonStr)}`
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7-day expiry

  await db.dataExportRequest.create({
    data: { tenantId, status: "ready", downloadUrl, expiresAt, requestedBy: adminCtx.adminUserId },
  })

  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "data_export", targetType: "data_export", targetId: tenantId, reason: "DPDP data export", metadata: { modelsExported: 10 }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { downloadUrl, expiresAt }
}

export async function processDeletion(adminCtx: any, tenantId: string, reason: string): Promise<void> {
  // Verify prior export
  const completedExport = await db.dataExportRequest.findFirst({ where: { tenantId, status: "ready" } })
  if (!completedExport) throw new Error("Data export must be completed before deletion (DPDP compliance)")

  await db.dataDeletionRequest.create({
    data: { tenantId, status: "in_grace", graceEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), requestedBy: adminCtx.adminUserId },
  })
  await db.tenant.update({ where: { id: tenantId }, data: { status: "pending_deletion" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "data_deletion", targetType: "data_deletion", targetId: tenantId, reason, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function cancelDeletion(adminCtx: any, deletionRequestId: string): Promise<void> {
  const req = await db.dataDeletionRequest.findUnique({ where: { id: deletionRequestId } })
  if (!req) throw new Error("Deletion request not found")
  if (req.status !== "in_grace") throw new Error("Deletion is not in grace period")
  await db.dataDeletionRequest.update({ where: { id: deletionRequestId }, data: { status: "cancelled" } })
  await db.tenant.update({ where: { id: req.tenantId }, data: { status: "active" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "deletion_cancel", targetType: "data_deletion", targetId: deletionRequestId, reason: "Cancelled deletion within grace", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function executeHardDelete(adminCtx: any, deletionRequestId: string): Promise<void> {
  const req = await db.dataDeletionRequest.findUnique({ where: { id: deletionRequestId } })
  if (!req) throw new Error("Deletion request not found")
  if (req.status !== "in_grace") throw new Error("Deletion is not in grace period")
  if (req.graceEndsAt && req.graceEndsAt > new Date()) throw new Error("Grace period has not ended yet")

  const tenantId = req.tenantId
  // Cascade delete across key models (scoped by tenantId)
  await db.$transaction([
    db.user.deleteMany({ where: { tenantId } }),
    db.connectedChannel.deleteMany({ where: { tenantId } }),
    db.knowledgeDocument.deleteMany({ where: { tenantId } }),
    db.conversation.deleteMany({ where: { tenantId } }),
    db.universalInvoice.deleteMany({ where: { tenantId } }),
    db.universalPayment.deleteMany({ where: { tenantId } }),
    db.subscription.deleteMany({ where: { tenantId } }),
    db.aiActionProposal.deleteMany({ where: { tenantId } }),
    db.analyticsEvent.deleteMany({ where: { tenantId } }),
    db.dataExportRequest.deleteMany({ where: { tenantId } }),
    db.dataDeletionRequest.deleteMany({ where: { tenantId } }),
    db.tenant.delete({ where: { id: tenantId } }),
  ])
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "deletion_execute", targetType: "data_deletion", targetId: tenantId, reason: "Hard delete executed after grace period", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function getGstReturns(adminCtx: any, period: string): Promise<any> {
  // GSTR-1: outward supplies
  const invoices = await db.universalInvoice.findMany({
    where: { kind: "invoice", status: { in: ["sent", "paid"] } },
    select: { invoiceNumber: true, customerName: true, customerGstin: true, totalTaxable: true, cgstAmount: true, sgstAmount: true, igstAmount: true, grandTotal: true, createdAt: true },
  })
  return { period, gstr1: invoices, gstr3b: { totalTaxable: invoices.reduce((s, i) => s + (i.totalTaxable || 0), 0), totalGst: invoices.reduce((s, i) => s + (i.cgstAmount + i.sgstAmount + i.igstAmount || 0), 0) } }
}

export async function getCertInIncidents(filters: { fromDate?: Date; toDate?: Date; severity?: string; status?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.severity) where.severity = filters.severity
  if (filters.status) where.status = filters.status
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const [rows, total] = await Promise.all([
    db.incident.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.incident.count({ where }),
  ])
  // Check 6-hour timer
  const rowsWithTimer = rows.map(r => {
    const sixHoursLater = new Date(r.createdAt.getTime() + 6 * 60 * 60 * 1000)
    const breached = sixHoursLater < new Date() && !r.certInReported
    return { ...r, certInTimer: { sixHourEnd: sixHoursLater, breached } }
  })
  return { rows: rowsWithTimer, total }
}

export async function getRbiRefundTat(filters: { fromDate?: Date; toDate?: Date; breached?: boolean }): Promise<{ rows: any[]; total: number }> {
  const where: any = { type: "refund" }
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const refunds = await db.billingAdjustment.findMany({ where, orderBy: { createdAt: "desc" } })
  const rows = refunds.map(r => {
    const tatDays = r.executedAt ? Math.round((r.executedAt.getTime() - r.createdAt.getTime()) / (24 * 60 * 60 * 1000))
      : Math.round((Date.now() - r.createdAt.getTime()) / (24 * 60 * 60 * 1000))
    const breached = tatDays > 7
    return { ...r, tatDays, breached }
  })
  const filtered = filters.breached !== undefined ? rows.filter(r => r.breached === filters.breached) : rows
  return { rows: filtered, total: filtered.length }
}

export async function breachNotification(adminCtx: any, params: { title: string; description: string; affectedTenants: string[]; severity: string }): Promise<any> {
  const incident = await db.incident.create({
    data: {
      title: params.title,
      severity: params.severity,
      status: "investigating",
      impact: JSON.stringify({ affectedTenants: params.affectedTenants }),
    },
  })
  await db.complianceReport.create({
    data: { type: "dpdp", period: new Date().toISOString().slice(0, 10), status: "draft", createdBy: adminCtx.adminUserId },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "breach_notification", targetType: "incident", targetId: incident.id, reason: params.description, metadata: params, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return incident
}

export { enforceRetentionPolicy }
