// src/lib/admin/ai-employee-admin-service.ts
// Admin Panel Phase 3 — AI Employee governance service.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

const ROLE_IDS = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]

export async function listAllEmployees(filters: { roleId?: string; enabled?: boolean; vertical?: string; tenantId?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.roleId) where.roleId = filters.roleId
  if (filters.enabled !== undefined) where.isActive = filters.enabled
  if (filters.tenantId) where.tenantId = filters.tenantId
  const [rows, total] = await Promise.all([
    db.aiEmployeeRoleConfig.findMany({
      where,
      include: { tenant: { select: { id: true, name: true, businessType: true } } },
      orderBy: { tenantId: "asc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.aiEmployeeRoleConfig.count({ where }),
  ])
  // Filter by vertical if provided (tenant's businessType)
  const filtered = filters.vertical ? rows.filter(r => r.tenant?.businessType === filters.vertical) : rows
  return { rows: filtered, total: filtered.length }
}

export async function getEmployeeRoi(filters: { roleId?: string; tenantId?: string; fromDate: Date; toDate: Date }): Promise<{ perRole: any[]; totalSavings: number; totalAiCost: number; roiMultiple: number }> {
  const where: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate } }
  if (filters.roleId) where.roleId = filters.roleId
  if (filters.tenantId) where.tenantId = filters.tenantId

  const proposals = await db.aiActionProposal.findMany({ where, select: { roleId: true, estimatedCostPaise: true, estimatedValuePaise: true, status: true } })

  // Per-role ROI
  const perRoleMap: Record<string, { count: number; savingsPaise: number; costPaise: number }> = {}
  for (const p of proposals) {
    const role = p.roleId || "unknown"
    if (!perRoleMap[role]) perRoleMap[role] = { count: 0, savingsPaise: 0, costPaise: 0 }
    perRoleMap[role].count++
    perRoleMap[role].savingsPaise += p.estimatedValuePaise || 0
    perRoleMap[role].costPaise += p.estimatedCostPaise || 0
  }

  const perRole = Object.entries(perRoleMap).map(([roleId, v]) => ({
    roleId,
    count: v.count,
    rupeesSaved: Math.round(v.savingsPaise / 100),
    costInr: Math.round(v.costPaise / 100),
  }))

  const totalSavings = perRole.reduce((s, r) => s + r.rupeesSaved, 0)
  const totalAiCost = perRole.reduce((s, r) => s + r.costInr, 0)
  const roiMultiple = totalAiCost > 0 ? Math.round((totalSavings / totalAiCost) * 100) / 100 : 0

  return { perRole, totalSavings, totalAiCost, roiMultiple }
}

export async function getEmployeeDetail(roleId: string, tenantId: string): Promise<any> {
  const config = await db.aiEmployeeRoleConfig.findFirst({ where: { roleId, tenantId } })
  const tickHistory = await db.aiActionLog.findMany({ where: { tenantId, roleId }, orderBy: { createdAt: "desc" }, take: 100 })
  const proposals = await db.aiActionProposal.findMany({ where: { tenantId, roleId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, proposalType: true, status: true, title: true, createdAt: true, estimatedCostPaise: true, estimatedValuePaise: true } })
  const budget = await db.copilotTenantBudget.findUnique({ where: { tenantId } })
  const learningPairs = await db.copilotLearningPair.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 20 })

  // Approval rate stats
  const totalProposals = proposals.length
  const approved = proposals.filter(p => p.status === "approved" || p.status === "executed").length
  const rejected = proposals.filter(p => p.status === "rejected").length
  const approvalRate = totalProposals > 0 ? Math.round((approved / totalProposals) * 100) : 0

  return {
    config,
    tickHistory,
    proposals,
    budget,
    learningPairs,
    learning: { totalProposals, approved, rejected, approvalRate },
  }
}

export async function updateEmployeeConfig(adminCtx: any, tenantId: string, roleId: string, patch: { commandTemplate?: string; persona?: string; autonomyTier?: number; config?: string }): Promise<void> {
  const existing = await db.aiEmployeeRoleConfig.findFirst({ where: { roleId, tenantId } })
  if (!existing) throw new Error("AI Employee config not found")
  const data: any = {}
  if (patch.autonomyTier !== undefined) data.autonomyTier = patch.autonomyTier
  if (patch.config !== undefined) data.config = patch.config
  await db.aiEmployeeRoleConfig.update({ where: { id: existing.id }, data })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "ai_employee_config_update", targetType: "ai_employee", targetId: `${tenantId}/${roleId}`, reason: `Updated config for ${roleId}`, metadata: patch, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function toggleRoleGlobally(adminCtx: any, roleId: string, enabled: boolean): Promise<{ affectedTenantsCount: number }> {
  const result = await db.aiEmployeeRoleConfig.updateMany({ where: { roleId }, data: { isActive: enabled } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "ai_employee_toggle", targetType: "ai_employee", targetId: roleId, reason: `${enabled ? "Enabled" : "Disabled"} ${roleId} globally`, metadata: { enabled, affected: result.count }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { affectedTenantsCount: result.count }
}

export async function getLearningLoopHealth(filters: { roleId?: string; tenantId?: string; fromDate: Date; toDate: Date }): Promise<{ approvalRatesByRole: any[]; rejectionPatterns: any[]; learningPairs: any[] }> {
  const where: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate } }
  if (filters.roleId) where.roleId = filters.roleId
  if (filters.tenantId) where.tenantId = filters.tenantId

  const proposals = await db.aiActionProposal.findMany({ where, select: { roleId: true, status: true, proposalType: true } })

  // Approval rates by role
  const roleStats: Record<string, { total: number; approved: number; rejected: number }> = {}
  for (const p of proposals) {
    const role = p.roleId || "unknown"
    if (!roleStats[role]) roleStats[role] = { total: 0, approved: 0, rejected: 0 }
    roleStats[role].total++
    if (p.status === "approved" || p.status === "executed") roleStats[role].approved++
    if (p.status === "rejected") roleStats[role].rejected++
  }
  const approvalRatesByRole = Object.entries(roleStats).map(([roleId, v]) => ({
    roleId, ...v,
    approvalRate: v.total > 0 ? Math.round((v.approved / v.total) * 100) : 0,
  }))

  // Rejection patterns (by proposalType)
  const typeStats: Record<string, number> = {}
  for (const p of proposals.filter(p => p.status === "rejected")) {
    typeStats[p.proposalType] = (typeStats[p.proposalType] || 0) + 1
  }
  const rejectionPatterns = Object.entries(typeStats).map(([type, count]) => ({ proposalType: type, count })).sort((a, b) => b.count - a.count).slice(0, 10)

  // Learning pairs
  const pairWhere: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate } }
  if (filters.tenantId) pairWhere.tenantId = filters.tenantId
  const learningPairs = await db.copilotLearningPair.findMany({ where: pairWhere, orderBy: { createdAt: "desc" }, take: 50 })

  return { approvalRatesByRole, rejectionPatterns, learningPairs }
}

export async function applyLearningPair(adminCtx: any, pairId: string): Promise<void> {
  const pair = await db.copilotLearningPair.findUnique({ where: { id: pairId } })
  if (!pair) throw new Error("Learning pair not found")
  if (pair.status !== "pending") throw new Error("Learning pair is not pending")

  // Update TenantToolOverride.customExamples with the preferred text
  if (pair.rejectedToolCalls) {
    const toolCalls = JSON.parse(pair.rejectedToolCalls)
    for (const tc of toolCalls) {
      if (tc.slug) {
        const override = await db.tenantToolOverride.findUnique({ where: { tenantId_toolSlug: { tenantId: pair.tenantId, toolSlug: tc.slug } } })
        if (override) {
          const examples = override.customExamples ? JSON.parse(override.customExamples) : []
          if (pair.preferredText) examples.push({ preferred: pair.preferredText, rejected: pair.rejectedText })
          await db.tenantToolOverride.update({ where: { id: override.id }, data: { customExamples: JSON.stringify(examples) } })
        }
      }
    }
  }
  await db.copilotLearningPair.update({ where: { id: pairId }, data: { status: "applied" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "learning_pair_apply", targetType: "ai_employee", targetId: pairId, reason: "Applied learning pair", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function discardLearningPair(adminCtx: any, pairId: string): Promise<void> {
  await db.copilotLearningPair.update({ where: { id: pairId }, data: { status: "discarded" } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "learning_pair_discard", targetType: "ai_employee", targetId: pairId, reason: "Discarded learning pair", ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function getBudgetEnforcement(filters: { percentUsedMin?: number; tenantId?: string }): Promise<{ tenants: any[] }> {
  const where: any = {}
  if (filters.tenantId) where.tenantId = filters.tenantId
  const budgets = await db.copilotTenantBudget.findMany({ where, include: { tenant: { select: { name: true, businessType: true } } } })
  const tenants = budgets.map(b => {
    const percentUsed = b.monthlyTokenCap > 0 ? Math.round((b.tokensUsedThisMonth / b.monthlyTokenCap) * 100) : 0
    return {
      tenantId: b.tenantId,
      tenantName: b.tenant?.name,
      businessType: b.tenant?.businessType,
      budgetTokens: b.monthlyTokenCap,
      usedTokens: b.tokensUsedThisMonth,
      percentUsed,
      failClosedVerticals: b.failClosedVerticals,
    }
  }).filter(t => filters.percentUsedMin === undefined || t.percentUsed >= filters.percentUsedMin)
  return { tenants }
}

export async function bulkResetBudgets(adminCtx: any): Promise<{ resetCount: number }> {
  const result = await db.copilotTenantBudget.updateMany({ data: { tokensUsedThisMonth: 0, lastResetAt: new Date() } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "budget_bulk_reset", targetType: "ai_employee", targetId: "all", reason: "Bulk reset all AI budgets", metadata: { resetCount: result.count }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { resetCount: result.count }
}
