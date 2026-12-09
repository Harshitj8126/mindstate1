// src/lib/admin/reseller-service.ts
// Admin Panel Phase 4 — White-label reseller management.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function listResellers(filters: { status?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.status) where.status = filters.status
  const [rows, total] = await Promise.all([
    db.reseller.findMany({ where, include: { tenants: true }, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset }),
    db.reseller.count({ where }),
  ])
  const rowsWithStats = rows.map(r => ({ ...r, tenantCount: r.tenants?.length || 0 }))
  return { rows: rowsWithStats, total }
}

export async function getResellerDetail(id: string): Promise<any> {
  const reseller = await db.reseller.findUnique({ where: { id }, include: { tenants: true } })
  if (!reseller) return null
  // Compute revenue share
  let grossMrr = 0
  for (const rt of reseller.tenants) {
    try {
      const sub = await db.subscription.findUnique({ where: { tenantId: rt.tenantId } })
      if (sub && sub.status === "active") grossMrr += sub.amount || 0
    } catch {}
  }
  const payoutAmount = Math.round(grossMrr * reseller.revenueSharePercent / 100)
  return { ...reseller, grossMrr, revenueSharePercent: reseller.revenueSharePercent, payoutAmount }
}

export async function createReseller(adminCtx: any, params: any): Promise<any> {
  const reseller = await db.reseller.create({ data: { name: params.name, logoUrl: params.logoUrl, primaryColor: params.primaryColor || "#145A32", secondaryColor: params.secondaryColor || "#0F4226", accentColor: params.accentColor || "#F59E0B", customDomain: params.customDomain, revenueSharePercent: params.revenueSharePercent || 15, contactName: params.contactName, contactEmail: params.contactEmail, contactPhone: params.contactPhone, status: "active" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_create", targetType: "white_label", targetId: reseller.id, reason: `Created reseller: ${params.name}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return reseller
}

export async function updateReseller(adminCtx: any, id: string, patch: any): Promise<void> {
  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.logoUrl !== undefined) data.logoUrl = patch.logoUrl
  if (patch.primaryColor !== undefined) data.primaryColor = patch.primaryColor
  if (patch.customDomain !== undefined) data.customDomain = patch.customDomain
  if (patch.revenueSharePercent !== undefined) data.revenueSharePercent = patch.revenueSharePercent
  await db.reseller.update({ where: { id }, data })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_update", targetType: "white_label", targetId: id, reason: "Updated reseller", metadata: patch, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function suspendReseller(adminCtx: any, id: string, reason: string): Promise<void> {
  await db.reseller.update({ where: { id }, data: { status: "suspended" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_suspend", targetType: "white_label", targetId: id, reason, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function reinstateReseller(adminCtx: any, id: string): Promise<void> {
  await db.reseller.update({ where: { id }, data: { status: "active" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_reinstate", targetType: "white_label", targetId: id, reason: "Reinstated reseller", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function addResellerTenant(adminCtx: any, resellerId: string, tenantId: string): Promise<void> {
  await db.resellerTenant.create({ data: { resellerId, tenantId } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_tenant_add", targetType: "white_label", targetId: resellerId, reason: `Added tenant ${tenantId} to reseller`, metadata: { tenantId }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function removeResellerTenant(adminCtx: any, resellerId: string, tenantId: string): Promise<void> {
  await db.resellerTenant.deleteMany({ where: { resellerId, tenantId } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_tenant_remove", targetType: "white_label", targetId: resellerId, reason: `Removed tenant ${tenantId} from reseller`, metadata: { tenantId }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function revenueSharePayouts(adminCtx: any, resellerId: string, month: string): Promise<any> {
  const reseller = await db.reseller.findUnique({ where: { id: resellerId }, include: { tenants: true } })
  if (!reseller) throw new Error("Reseller not found")
  let grossMrr = 0
  for (const rt of reseller.tenants) {
    try {
      const sub = await db.subscription.findUnique({ where: { tenantId: rt.tenantId } })
      if (sub && sub.status === "active") grossMrr += sub.amount || 0
    } catch {}
  }
  const payoutAmount = Math.round(grossMrr * reseller.revenueSharePercent / 100)
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "reseller_payout", targetType: "white_label", targetId: resellerId, reason: `Payout for ${month}: ₹${payoutAmount}`, metadata: { month, grossMrr, payoutAmount }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { grossMrr, revenueSharePercent: reseller.revenueSharePercent, payoutAmount, payoutStatus: "processed" }
}
