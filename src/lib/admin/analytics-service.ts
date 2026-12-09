// src/lib/admin/analytics-service.ts
// Admin Panel Phase 4 — Analytics + monitoring service.

import { db } from "../db"

export async function platformWide(filters: { range: string; fromDate?: Date; toDate?: Date }): Promise<any> {
  const fromDate = filters.fromDate || new Date(Date.now() - 30 * 86400000)
  const toDate = filters.toDate || new Date()
  const [activeTenants, cancelledTenants, allTenants] = await Promise.all([
    db.tenant.count({ where: { status: "active" } }),
    db.tenant.count({ where: { status: "cancelled", createdAt: { gte: fromDate, lte: toDate } } }),
    db.tenant.count({ where: { createdAt: { gte: fromDate, lte: toDate } } }),
  ])
  let mrr = 0
  try {
    const subs = await db.subscription.findMany({ where: { status: { in: ["active", "trialing"] } }, select: { amount: true } })
    mrr = subs.reduce((s, sub) => s + (sub.amount || 0), 0)
  } catch {}
  return { mrr, arr: mrr * 12, activeTenants, cancelledTenants, churnRate: activeTenants > 0 ? (cancelledTenants / (activeTenants + cancelledTenants)) * 100 : 0 }
}

export async function perVertical(filters: { range: string; vertical?: string }): Promise<{ rows: any[] }> {
  const tenants = await db.tenant.findMany({ select: { businessType: true, planTier: true, status: true } })
  const byVertical: Record<string, { count: number; active: number }> = {}
  for (const t of tenants) {
    const vt = t.businessType
    if (!byVertical[vt]) byVertical[vt] = { count: 0, active: 0 }
    byVertical[vt].count++
    if (t.status === "active") byVertical[vt].active++
  }
  const rows = Object.entries(byVertical).map(([vertical, v]) => ({ vertical, tenantCount: v.count, activeTenants: v.active }))
  return { rows: filters.vertical ? rows.filter(r => r.vertical === filters.vertical) : rows }
}

export async function perPlan(filters: { range: string; planTier?: string }): Promise<{ rows: any[] }> {
  const tenants = await db.tenant.findMany({ select: { planTier: true, status: true } })
  const byPlan: Record<string, { count: number; active: number }> = {}
  for (const t of tenants) {
    if (!byPlan[t.planTier]) byPlan[t.planTier] = { count: 0, active: 0 }
    byPlan[t.planTier].count++
    if (t.status === "active") byPlan[t.planTier].active++
  }
  const rows = Object.entries(byPlan).map(([planTier, v]) => ({ planTier, tenantCount: v.count, activeTenants: v.active }))
  return { rows: filters.planTier ? rows.filter(r => r.planTier === filters.planTier) : rows }
}

export async function funnel(filters: { range: string; vertical?: string }): Promise<{ steps: any[] }> {
  const where: any = {}
  if (filters.vertical) where.businessType = filters.vertical
  const tenants = await db.tenant.findMany({ where, select: { id: true, profileComplete: true, createdAt: true } })
  const step1Count = tenants.length
  let step2Count = 0, step3Count = 0, step4Count = step2Count + step3Count, step5Count = 0
  for (const t of tenants) {
    const docs = await db.knowledgeDocument.count({ where: { tenantId: t.id } }).catch(() => 0)
    if (docs > 0) step2Count++
    const channels = await db.connectedChannel.count({ where: { tenantId: t.id } }).catch(() => 0)
    if (channels > 0) step3Count++
    if (t.profileComplete) step5Count++
  }
  return { steps: [
    { step: 1, name: "Named", count: step1Count, conversionRate: 100 },
    { step: 2, name: "Uploaded", count: step2Count, conversionRate: step1Count > 0 ? Math.round((step2Count / step1Count) * 100) : 0 },
    { step: 3, name: "WhatsApp", count: step3Count, conversionRate: step2Count > 0 ? Math.round((step3Count / step2Count) * 100) : 0 },
    { step: 4, name: "Widget", count: step4Count, conversionRate: step3Count > 0 ? Math.round((step4Count / step3Count) * 100) : 0 },
    { step: 5, name: "Test", count: step5Count, conversionRate: step4Count > 0 ? Math.round((step5Count / step4Count) * 100) : 0 },
  ]}
}

export async function retention(filters: { cohortMonth: string; vertical?: string; planTier?: string }): Promise<{ d1: number; d7: number; d30: number }> {
  const cohortDate = new Date(filters.cohortMonth + "-01")
  const where: any = { createdAt: { gte: cohortDate, lt: new Date(cohortDate.getFullYear(), cohortDate.getMonth() + 1, 1) } }
  if (filters.vertical) where.businessType = filters.vertical
  if (filters.planTier) where.planTier = filters.planTier
  const tenants = await db.tenant.findMany({ where, select: { id: true, createdAt: true } })
  if (tenants.length === 0) return { d1: 0, d7: 0, d30: 0 }
  let d1Active = 0, d7Active = 0, d30Active = 0
  for (const t of tenants) {
    const d1Events = await db.analyticsEvent.count({ where: { tenantId: t.id, createdAt: { gte: new Date(t.createdAt.getTime() + 86400000), lt: new Date(t.createdAt.getTime() + 2 * 86400000) } } }).catch(() => 0)
    if (d1Events > 0) d1Active++
    const d7Events = await db.analyticsEvent.count({ where: { tenantId: t.id, createdAt: { gte: new Date(t.createdAt.getTime() + 6 * 86400000), lt: new Date(t.createdAt.getTime() + 8 * 86400000) } } }).catch(() => 0)
    if (d7Events > 0) d7Active++
    const d30Events = await db.analyticsEvent.count({ where: { tenantId: t.id, createdAt: { gte: new Date(t.createdAt.getTime() + 29 * 86400000), lt: new Date(t.createdAt.getTime() + 31 * 86400000) } } }).catch(() => 0)
    if (d30Events > 0) d30Active++
  }
  return { d1: Math.round((d1Active / tenants.length) * 100), d7: Math.round((d7Active / tenants.length) * 100), d30: Math.round((d30Active / tenants.length) * 100) }
}

export async function aiCost(filters: { range: string; groupBy: string }): Promise<{ rows: any[] }> {
  // Aggregate from AiActionProposal estimatedCostPaise
  const proposals = await db.aiActionProposal.findMany({ select: { roleId: true, estimatedCostPaise: true, estimatedValuePaise: true } })
  if (filters.groupBy === "role") {
    const byRole: Record<string, number> = {}
    for (const p of proposals) { const r = p.roleId || "unknown"; byRole[r] = (byRole[r] || 0) + (p.estimatedCostPaise || 0) }
    return { rows: Object.entries(byRole).map(([groupKey, costPaise]) => ({ groupKey, costInr: Math.round(costPaise / 100) })) }
  }
  return { rows: [{ groupKey: "all", costInr: Math.round(proposals.reduce((s, p) => s + (p.estimatedCostPaise || 0), 0) / 100) }] }
}

export async function errorMonitoring(filters: { range: string; route?: string }): Promise<any> {
  const fromDate = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const errors = await db.analyticsEvent.count({ where: { createdAt: { gte: fromDate }, eventType: { startsWith: "error_" } } }).catch(() => 0)
  const total = await db.analyticsEvent.count({ where: { createdAt: { gte: fromDate } } }).catch(() => 0)
  return { rate5xx: total > 0 ? Math.round((errors / total) * 10000) / 100 : 0, rate4xx: 0, topErrorEndpoints: [], trends: [] }
}

export async function realtimeActiveUsers(): Promise<{ concurrentTenants: number; concurrentAdmins: number }> {
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000)
  const [concurrentTenants, concurrentAdmins] = await Promise.all([
    db.analyticsEvent.findMany({ where: { createdAt: { gte: fiveMinAgo } }, select: { tenantId: true }, distinct: ["tenantId"] }).catch(() => []),
    db.adminUser.count({ where: { isActive: true, lastLogin: { gte: fiveMinAgo } } }).catch(() => 0),
  ])
  return { concurrentTenants: concurrentTenants.length, concurrentAdmins }
}

export async function customReportBuilder(params: { metrics: string[]; dimensions: string[]; filters: any; range: string }): Promise<{ rows: any[]; columns: string[] }> {
  // Simple implementation — aggregate tenants by dimensions
  const where: any = {}
  if (params.filters?.vertical) where.businessType = params.filters.vertical
  if (params.filters?.planTier) where.planTier = params.filters.planTier
  const tenants = await db.tenant.findMany({ where, select: { id: true, name: true, businessType: true, planTier: true, status: true, createdAt: true, profileComplete: true } })
  const columns = [...params.dimensions, ...params.metrics]
  const rows = tenants.map(t => {
    const row: any = {}
    for (const d of params.dimensions) row[d] = (t as any)[d] || ""
    for (const m of params.metrics) {
      if (m === "tenantCount") row[m] = 1
      else if (m === "status") row[m] = t.status
      else row[m] = (t as any)[m] || 0
    }
    return row
  })
  return { rows, columns }
}

export async function exportReport(data: { rows: any[]; columns: string[] }, format: string): Promise<{ downloadUrl: string }> {
  if (format === "json") return { downloadUrl: `data:application/json,${encodeURIComponent(JSON.stringify(data.rows))}` }
  const headers = data.columns.join(",")
  const lines = data.rows.map(r => data.columns.map(c => r[c] ?? "").join(","))
  return { downloadUrl: `data:text/csv,${encodeURIComponent([headers, ...lines].join("\n"))}` }
}
