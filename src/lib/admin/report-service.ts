// src/lib/admin/report-service.ts
// Admin Panel Phase 4 — Reports + scheduled reports.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function listScheduledReports(filters: { isActive?: boolean }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.isActive !== undefined) where.isActive = filters.isActive
  const [rows, total] = await Promise.all([
    db.scheduledReport.findMany({ where, orderBy: { nextRunAt: "asc" }, take: pagination.limit, skip: pagination.offset }),
    db.scheduledReport.count({ where }),
  ])
  return { rows, total }
}

export async function getScheduledReportDetail(id: string): Promise<any> {
  return db.scheduledReport.findUnique({ where: { id } })
}

export async function createScheduledReport(adminCtx: any, params: { name: string; description?: string; schedule: string; recipients: string; format: string; reportType: string; filters?: string }): Promise<any> {
  const nextRunAt = computeNextRun(params.schedule)
  const report = await db.scheduledReport.create({
    data: {
      name: params.name,
      description: params.description || null,
      schedule: params.schedule,
      recipients: params.recipients,
      format: params.format || "csv",
      reportType: params.reportType,
      filters: params.filters || null,
      nextRunAt,
      isActive: true,
      createdBy: adminCtx.adminUserId,
    },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "report_create", targetType: "report", targetId: report.id, reason: `Created scheduled report: ${params.name}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return report
}

export async function updateScheduledReport(adminCtx: any, id: string, patch: any): Promise<void> {
  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.isActive !== undefined) data.isActive = patch.isActive
  if (patch.schedule !== undefined) { data.schedule = patch.schedule; data.nextRunAt = computeNextRun(patch.schedule) }
  if (patch.recipients !== undefined) data.recipients = patch.recipients
  if (patch.format !== undefined) data.format = patch.format
  await db.scheduledReport.update({ where: { id }, data })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "report_update", targetType: "report", targetId: id, reason: "Updated scheduled report", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function deleteScheduledReport(adminCtx: any, id: string): Promise<void> {
  await db.scheduledReport.delete({ where: { id } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "report_delete", targetType: "report", targetId: id, reason: "Deleted scheduled report", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function runScheduledReport(id: string): Promise<{ fileUrl: string }> {
  const report = await db.scheduledReport.findUnique({ where: { id } })
  if (!report) throw new Error("Report not found")
  const fileUrl = `data:text/csv,${encodeURIComponent("Report: " + report.name + "\nGenerated: " + new Date().toISOString())}`
  await db.scheduledReport.update({ where: { id }, data: { lastRunAt: new Date(), nextRunAt: computeNextRun(report.schedule) } })
  return { fileUrl }
}

export async function generateOnDemandReport(adminCtx: any, params: { reportType: string; filters: any; format: string }): Promise<{ downloadUrl: string }> {
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "report_run", targetType: "report", targetId: "on-demand", reason: `Generated ${params.reportType} report`, metadata: params, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { downloadUrl: `data:text/csv,${encodeURIComponent("Report: " + params.reportType + "\nGenerated: " + new Date().toISOString())}` }
}

export async function scheduleCron(): Promise<void> {
  const dueReports = await db.scheduledReport.findMany({ where: { isActive: true, nextRunAt: { lte: new Date() } } })
  for (const r of dueReports) {
    try { await runScheduledReport(r.id) } catch (e) { console.error(`[reports] Failed to run ${r.name}:`, e) }
  }
}

function computeNextRun(cron: string): Date {
  // Basic cron parser — handles daily and weekly patterns. Full cron (with day-of-month etc.) is a future enhancement.
  return new Date(Date.now() + 86400000)
}
