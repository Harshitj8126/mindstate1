// src/lib/admin/asset-promo-admin-service.ts
// Admin Panel Phase 3 — ASSET promotion review queue.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

const REGULATED_KEYWORDS: Record<string, string[]> = {
  medical: ["medicine", "drug", "pharmacy", "prescription", "doctor", "hospital", "clinic", "treatment", "cure", "disease"],
  finance: ["loan", "emi", "interest", "investment", "mutual fund", "stock", "trading", "insurance", "credit card", "crypto"],
  political: ["vote", "election", "party", "candidate", "campaign", "rally", "bjp", "congress", "aap", "modi", "rahul"],
}

function classifyCategory(title: string, body: string): string {
  const text = (title + " " + body).toLowerCase()
  for (const [cat, keywords] of Object.entries(REGULATED_KEYWORDS)) {
    for (const kw of keywords) if (text.includes(kw)) return cat
  }
  return "other"
}

export async function listPromos(filters: { status?: string; vertical?: string; category?: string; fromDate?: Date; toDate?: Date }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.status) where.status = filters.status
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const [rows, total] = await Promise.all([
    db.assetPromotion.findMany({
      where,
      include: { tenant: { select: { id: true, name: true, businessType: true, planTier: true, assetPromoTrusted: true, assetPromoSuspended: true } } },
      orderBy: { createdAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.assetPromotion.count({ where }),
  ])
  // Attach category
  const rowsWithCategory = rows.map(r => ({ ...r, category: classifyCategory(r.title, r.body) }))
  // Filter by category if provided
  const filtered = filters.category ? rowsWithCategory.filter(r => r.category === filters.category) : rowsWithCategory
  return { rows: filtered, total: filtered.length }
}

export async function getPromoDetail(promoId: string): Promise<any> {
  const promo = await db.assetPromotion.findUnique({
    where: { id: promoId },
    include: { tenant: { select: { id: true, name: true, businessType: true, planTier: true, assetPromoTrusted: true, assetPromoSuspended: true } } },
  })
  if (!promo) return null
  return { ...promo, category: classifyCategory(promo.title, promo.body) }
}

export async function approvePromo(adminCtx: any, promoId: string, feedback?: string): Promise<void> {
  await db.assetPromotion.update({ where: { id: promoId }, data: { status: "approved", reviewStatus: "approved", reviewReason: feedback || "Approved by admin" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "promo_approve", targetType: "asset_promo", targetId: promoId, reason: feedback || "Approved", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function rejectPromo(adminCtx: any, promoId: string, reason: string): Promise<void> {
  await db.assetPromotion.update({ where: { id: promoId }, data: { status: "rejected", reviewStatus: "rejected", reviewReason: reason } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "promo_reject", targetType: "asset_promo", targetId: promoId, reason, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function complianceApprove(adminCtx: any, promoId: string): Promise<void> {
  await db.assetPromotion.update({ where: { id: promoId }, data: { reviewStatus: "approved" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "promo_compliance_approve", targetType: "asset_promo", targetId: promoId, reason: "Compliance officer approved", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function markTrusted(adminCtx: any, tenantId: string): Promise<void> {
  await db.tenant.update({ where: { id: tenantId }, data: { assetPromoTrusted: true } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "tenant_trust", targetType: "tenant", targetId: tenantId, reason: "Marked as trusted for ASSET promos", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function revokeTrust(adminCtx: any, tenantId: string): Promise<void> {
  await db.tenant.update({ where: { id: tenantId }, data: { assetPromoTrusted: false } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "tenant_trust_revoke", targetType: "tenant", targetId: tenantId, reason: "Revoked ASSET trust", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function suspendTenant(adminCtx: any, tenantId: string, reason: string): Promise<void> {
  await db.tenant.update({ where: { id: tenantId }, data: { assetPromoSuspended: true } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "tenant_promo_suspend", targetType: "tenant", targetId: tenantId, reason, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function reinstateTenant(adminCtx: any, tenantId: string): Promise<void> {
  await db.tenant.update({ where: { id: tenantId }, data: { assetPromoSuspended: false } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "tenant_promo_reinstate", targetType: "tenant", targetId: tenantId, reason: "Reinstated ASSET promos", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function promoAnalytics(filters: { fromDate: Date; toDate: Date; vertical?: string }): Promise<any> {
  const where: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate }, status: "sent" }
  const promos = await db.assetPromotion.findMany({ where, include: { tenant: { select: { businessType: true } } } })
  const totalReach = promos.reduce((s, p) => s + (p.audienceSize || 0), 0)
  const avgReach = promos.length > 0 ? Math.round(totalReach / promos.length) : 0
  const avgCost = promos.length > 0 ? Math.round(promos.reduce((s, p) => s + (p.costPaise || 0), 0) / promos.length / 100) : 0

  // By vertical
  const byVertical: Record<string, { count: number; totalReach: number }> = {}
  for (const p of promos) {
    const vt = p.tenant?.businessType || "unknown"
    if (!byVertical[vt]) byVertical[vt] = { count: 0, totalReach: 0 }
    byVertical[vt].count++
    byVertical[vt].totalReach += p.audienceSize || 0
  }

  return { totalPromos: promos.length, avgReach, avgCost, byVertical: Object.entries(byVertical).map(([vertical, v]) => ({ vertical, ...v })) }
}
