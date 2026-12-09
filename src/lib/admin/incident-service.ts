// src/lib/admin/incident-service.ts
// Admin Panel Phase 4 — Incident management with CERT-In 6-hour timer.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function listIncidents(filters: { status?: string; severity?: string; fromDate?: Date; toDate?: Date }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.status) where.status = filters.status
  if (filters.severity) where.severity = filters.severity
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const [rows, total] = await Promise.all([
    db.incident.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.incident.count({ where }),
  ])
  const rowsWithTimer = rows.map(r => {
    const sixHourEnd = new Date(r.createdAt.getTime() + 6 * 60 * 60 * 1000)
    return { ...r, certInTimer: { sixHourEnd, breached: sixHourEnd < new Date() && !r.certInReported } }
  })
  return { rows: rowsWithTimer, total }
}

export async function getIncidentDetail(id: string): Promise<any> {
  const incident = await db.incident.findUnique({ where: { id } })
  if (!incident) return null
  const sixHourEnd = new Date(incident.createdAt.getTime() + 6 * 60 * 60 * 1000)
  return { ...incident, certInTimer: { sixHourEnd, breached: sixHourEnd < new Date() && !incident.certInReported }, impact: incident.impact ? JSON.parse(incident.impact) : null }
}

export async function createIncident(adminCtx: any, params: { title: string; severity: string; impact?: any }): Promise<any> {
  const incident = await db.incident.create({
    data: {
      title: params.title,
      severity: params.severity,
      status: "investigating",
      impact: params.impact ? JSON.stringify(params.impact) : null,
    },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "incident_create", targetType: "incident", targetId: incident.id, reason: `Created ${params.severity} incident: ${params.title}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return incident
}

export async function acknowledgeIncident(adminCtx: any, id: string): Promise<void> {
  await db.incident.update({ where: { id }, data: { status: "identified" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "incident_acknowledge", targetType: "incident", targetId: id, reason: "Acknowledged incident", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function resolveIncident(adminCtx: any, id: string, params: { postMortemUrl?: string }): Promise<void> {
  await db.incident.update({ where: { id }, data: { status: "resolved", resolvedAt: new Date(), postMortemUrl: params.postMortemUrl || null } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "incident_resolve", targetType: "incident", targetId: id, reason: "Resolved incident", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function generateCertInReport(adminCtx: any, incidentId: string): Promise<{ fileUrl: string }> {
  const incident = await db.incident.findUnique({ where: { id: incidentId } })
  if (!incident) throw new Error("Incident not found")
  await db.incident.update({ where: { id: incidentId }, data: { certInReported: true, certInReportedAt: new Date() } })
  await db.complianceReport.create({ data: { type: "cert_in", period: new Date().toISOString().slice(0, 10), status: "filed", createdBy: adminCtx.adminUserId } })
  const reportContent = `CERT-In Incident Report (Annexure I)\n\nIncident ID: ${incident.id}\nTitle: ${incident.title}\nSeverity: ${incident.severity}\nReported At: ${incident.createdAt.toISOString()}\nReported By: ${adminCtx.adminUserId}\n\nDetails:\n${incident.impact || "No impact details"}`
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "cert_in_report", targetType: "incident", targetId: incidentId, reason: "Generated CERT-In report", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { fileUrl: `data:text/plain,${encodeURIComponent(reportContent)}` }
}
