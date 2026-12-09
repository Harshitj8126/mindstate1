// src/lib/admin/audit-log-service.ts
//
// Admin Panel Phase 1 — Audit log service.
// Called by EVERY admin route handler after a successful write action.
// Retention: 7 years for financial actions, 3 years for general actions.

import { db } from "../db"

export async function writeAdminAuditLog(params: {
  adminUserId: string
  actionType: string
  targetType: string
  targetId?: string
  reason?: string
  metadata?: any
  ip?: string
  userAgent?: string
}): Promise<any> {
  return db.adminAuditLog.create({
    data: {
      adminUserId: params.adminUserId,
      actionType: params.actionType,
      targetType: params.targetType,
      targetId: params.targetId || null,
      reason: params.reason || null,
      metadata: params.metadata ? JSON.stringify(params.metadata) : null,
      ip: params.ip || null,
      userAgent: params.userAgent || null,
    },
  })
}

export async function queryAdminAuditLog(
  filters: {
    adminUserId?: string
    actionType?: string
    targetType?: string
    targetId?: string
    fromDate?: Date
    toDate?: Date
    ip?: string
  },
  pagination: { limit: number; offset: number },
): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.adminUserId) where.adminUserId = filters.adminUserId
  if (filters.actionType) where.actionType = filters.actionType
  if (filters.targetType) where.targetType = filters.targetType
  if (filters.targetId) where.targetId = filters.targetId
  if (filters.ip) where.ip = filters.ip
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const [rows, total] = await Promise.all([
    db.adminAuditLog.findMany({
      where,
      include: { adminUser: { select: { id: true, name: true, email: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.adminAuditLog.count({ where }),
  ])
  return { rows, total }
}

export async function exportAuditLog(filters: {
  adminUserId?: string
  actionType?: string
  targetType?: string
  targetId?: string
  fromDate?: Date
  toDate?: Date
  ip?: string
}): Promise<string> {
  const { rows } = await queryAdminAuditLog(filters, { limit: 100000, offset: 0 })
  const headers = ["id", "adminUserId", "adminName", "adminEmail", "actionType", "targetType", "targetId", "reason", "ip", "userAgent", "createdAt"]
  const csvLines = [headers.join(",")]
  for (const row of rows) {
    const line = [
      row.id,
      row.adminUserId,
      row.adminUser?.name || "",
      row.adminUser?.email || "",
      row.actionType,
      row.targetType,
      row.targetId || "",
      (row.reason || "").replace(/,/g, ";").replace(/\n/g, " "),
      row.ip || "",
      row.userAgent || "",
      row.createdAt.toISOString(),
    ].join(",")
    csvLines.push(line)
  }
  return csvLines.join("\n")
}

export async function logPiiAccess(params: {
  adminUserId: string
  tenantId: string
  fields: string[]
  reason: string
  ip?: string
}): Promise<void> {
  await writeAdminAuditLog({
    adminUserId: params.adminUserId,
    actionType: "pii_access",
    targetType: "pii",
    targetId: params.tenantId,
    reason: params.reason,
    metadata: { fields: params.fields },
    ip: params.ip,
  })
}

export async function getPiiAccessLog(
  filters: { adminUserId?: string; tenantId?: string; fromDate?: Date; toDate?: Date },
  pagination: { limit: number; offset: number },
): Promise<{ rows: any[]; total: number }> {
  const where: any = { actionType: "pii_access" }
  if (filters.adminUserId) where.adminUserId = filters.adminUserId
  if (filters.tenantId) where.targetId = filters.tenantId
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const [rows, total] = await Promise.all([
    db.adminAuditLog.findMany({
      where,
      include: { adminUser: { select: { id: true, name: true, email: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.adminAuditLog.count({ where }),
  ])
  return { rows, total }
}

const FINANCIAL_ACTION_TYPES = ["refund_issue", "credit_issue", "waive_invoice", "plan_change"]
const FINANCIAL_RETENTION_YEARS = 7
const GENERAL_RETENTION_YEARS = 3

export async function enforceRetentionPolicy(): Promise<{ deletedFinancial: number; deletedGeneral: number }> {
  const now = new Date()
  const financialCutoff = new Date(now.getFullYear() - FINANCIAL_RETENTION_YEARS, now.getMonth(), now.getDate())
  const generalCutoff = new Date(now.getFullYear() - GENERAL_RETENTION_YEARS, now.getMonth(), now.getDate())

  const financialDeleted = await db.adminAuditLog.deleteMany({
    where: {
      createdAt: { lt: financialCutoff },
      actionType: { in: FINANCIAL_ACTION_TYPES },
    },
  })

  const generalDeleted = await db.adminAuditLog.deleteMany({
    where: {
      createdAt: { lt: generalCutoff },
      actionType: { notIn: FINANCIAL_ACTION_TYPES },
    },
  })

  return { deletedFinancial: financialDeleted.count, deletedGeneral: generalDeleted.count }
}
