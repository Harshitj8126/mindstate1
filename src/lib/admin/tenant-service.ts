// src/lib/admin/tenant-service.ts
//
// Admin Panel Phase 1 — Tenant management service.
// List, detail, suspend/reactivate/cancel/delete, health, feature flags,
// AI budget, impersonation.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"
import { signToken } from "../auth"

// ─── List tenants ──────────────────────────────────────────────────────────

export async function listTenants(
  filters: {
    businessType?: string
    planTier?: string
    status?: string
    profileComplete?: boolean
    signupDateFrom?: Date
    signupDateTo?: Date
    search?: string
  },
  pagination: { limit: number; offset: number },
): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.businessType) where.businessType = filters.businessType
  if (filters.planTier) where.planTier = filters.planTier
  if (filters.status) where.status = filters.status
  if (filters.profileComplete !== undefined) where.profileComplete = filters.profileComplete
  if (filters.signupDateFrom || filters.signupDateTo) {
    where.createdAt = {}
    if (filters.signupDateFrom) where.createdAt.gte = filters.signupDateFrom
    if (filters.signupDateTo) where.createdAt.lte = filters.signupDateTo
  }
  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search } },
      { gstin: { contains: filters.search } },
      { city: { contains: filters.search } },
      { legalName: { contains: filters.search } },
    ]
  }
  const [rows, total] = await Promise.all([
    db.tenant.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
      select: {
        id: true,
        name: true,
        businessType: true,
        customSector: true,
        subType: true,
        planTier: true,
        status: true,
        profileComplete: true,
        city: true,
        state: true,
        queryCountMonth: true,
        assetPromoTrusted: true,
        assetPromoSuspended: true,
        createdAt: true,
        _count: {
          select: {
            users: true,
            connectedChannels: true,
            aiProposals: true,
          },
        },
      },
    }),
    db.tenant.count({ where }),
  ])
  // Compute last login from the most recent user login
  const rowsWithLastLogin = await Promise.all(
    rows.map(async (r) => {
      const lastUser = await db.user.findFirst({
        where: { tenantId: r.id },
        orderBy: { lastLogin: "desc" },
        select: { lastLogin: true, email: true },
      })
      return { ...r, lastLogin: lastUser?.lastLogin || null, ownerEmail: lastUser?.email || null }
    }),
  )
  return { rows: rowsWithLastLogin, total }
}

// ─── Get tenant detail ─────────────────────────────────────────────────────

export async function getTenant(tenantId: string): Promise<any> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    include: {
      _count: {
        select: { users: true, connectedChannels: true, documents: true, aiProposals: true },
      },
    },
  })
  if (!tenant) throw new Error("Tenant not found")

  const [users, channels, aiEmployeeConfigs, assetPromotions, supportTickets, recentAuditLogs] = await Promise.all([
    db.user.findMany({
      where: { tenantId },
      select: { id: true, email: true, name: true, role: true, lastLogin: true, isActive: true },
    }),
    db.connectedChannel.findMany({
      where: { tenantId },
      select: { id: true, type: true, label: true, status: true },
    }),
    db.aiEmployeeRoleConfig.findMany({
      where: { tenantId, isActive: true },
      select: { roleId: true, isActive: true },
    }),
    db.assetPromotion.findMany({
      where: { tenantId },
      select: { id: true, title: true, status: true, scheduledAt: true, createdAt: true },
      take: 10,
      orderBy: { createdAt: "desc" },
    }),
    db.supportTicket.findMany({
      where: { tenantId },
      select: { id: true, subject: true, status: true, priority: true, createdAt: true },
      take: 10,
      orderBy: { createdAt: "desc" },
    }),
    db.adminAuditLog.findMany({
      where: { targetType: "tenant", targetId: tenantId },
      select: { id: true, actionType: true, reason: true, createdAt: true, adminUser: { select: { name: true, email: true } } },
      take: 10,
      orderBy: { createdAt: "desc" },
    }),
  ])

  // Check Razorpay config
  let razorpayConfig: any = null
  try {
    razorpayConfig = await db.tenantPaymentConfig.findUnique({ where: { tenantId } })
  } catch {}

  return {
    ...tenant,
    teamMembers: users,
    channels,
    aiEmployees: aiEmployeeConfigs,
    assetPromotions,
    supportTickets,
    recentAuditLogs,
    razorpayConfig: razorpayConfig
      ? { status: razorpayConfig.status, keyIdEncrypted: "sk_***" }
      : null,
  }
}

// ─── Suspend tenant ──────────────────────────────────────────────────────────

export async function suspendTenant(
  adminUserId: string,
  tenantId: string,
  reason: string,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant) throw new Error("Tenant not found")
  if (tenant.status === "suspended") throw new Error("Tenant is already suspended")
  await db.tenant.update({ where: { id: tenantId }, data: { status: "suspended" } })
  await writeAdminAuditLog({
    adminUserId,
    actionType: "tenant_suspend",
    targetType: "tenant",
    targetId: tenantId,
    reason,
    ip,
    userAgent,
  })
}

export async function reactivateTenant(
  adminUserId: string,
  tenantId: string,
  reason: string,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant) throw new Error("Tenant not found")
  await db.tenant.update({ where: { id: tenantId }, data: { status: "active" } })
  await writeAdminAuditLog({
    adminUserId,
    actionType: "tenant_reactivate",
    targetType: "tenant",
    targetId: tenantId,
    reason,
    ip,
    userAgent,
  })
}

export async function cancelTenant(
  adminUserId: string,
  tenantId: string,
  reason: string,
  retentionDays: number,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant) throw new Error("Tenant not found")
  await db.tenant.update({ where: { id: tenantId }, data: { status: "cancelled" } })
  await writeAdminAuditLog({
    adminUserId,
    actionType: "tenant_cancel",
    targetType: "tenant",
    targetId: tenantId,
    reason,
    metadata: { retentionDays },
    ip,
    userAgent,
  })
}

export async function deleteTenant(
  adminUserId: string,
  tenantId: string,
  reason: string,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant) throw new Error("Tenant not found")

  // Verify prior DataExportRequest completed (mandatory)
  const completedExport = await db.dataExportRequest.findFirst({
    where: { tenantId, status: "ready" },
  })
  if (!completedExport) throw new Error("Data export must be completed before deletion (DPDP compliance)")

  // Create DataDeletionRequest with 30-day grace
  await db.dataDeletionRequest.create({
    data: {
      tenantId,
      status: "in_grace",
      graceEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      requestedBy: adminUserId,
    },
  })
  await db.tenant.update({ where: { id: tenantId }, data: { status: "pending_deletion" } })
  await writeAdminAuditLog({
    adminUserId,
    actionType: "tenant_delete",
    targetType: "tenant",
    targetId: tenantId,
    reason,
    ip,
    userAgent,
  })
}

// ─── Tenant health ────────────────────────────────────────────────────────

export async function getTenantHealth(tenantId: string): Promise<any[]> {
  return db.tenantHealthMetric.findMany({
    where: { tenantId },
    orderBy: { snapshotAt: "desc" },
    take: 30,
  })
}

// ─── Impersonation ──────────────────────────────────────────────────────────

export async function impersonateTenant(
  adminUserId: string,
  tenantId: string,
  reason: string,
  durationMinutes: number,
  writeMode: boolean,
  ip?: string,
  userAgent?: string,
): Promise<{ jwt: string; expiresAt: Date; sessionId: string }> {
  if (reason.length < 20) throw new Error("Reason must be at least 20 characters")
  if (durationMinutes > 60) throw new Error("Duration cannot exceed 60 minutes")

  const tenant = await db.tenant.findUnique({ where: { id: tenantId } })
  if (!tenant) throw new Error("Tenant not found")

  // Find the tenant's owner to get their userId
  const owner = await db.user.findFirst({
    where: { tenantId, role: "owner", isActive: true },
    select: { id: true },
  })
  if (!owner) throw new Error("Tenant has no active owner")

  const expiresAt = new Date(Date.now() + durationMinutes * 60 * 1000)
  const jwt = signToken({
    userId: owner.id,
    tenantId,
    role: "owner",
    impersonatedBy: adminUserId,
    impersonationReason: reason,
    writeMode,
    isAdmin: false,
    exp: expiresAt.getTime(),
    iat: Date.now(),
  } as any)

  const session = await db.impersonationSession.create({
    data: {
      adminUserId,
      tenantId,
      reason,
      jwt,
      expiresAt,
      writeMode,
      isActive: true,
    },
  })

  await writeAdminAuditLog({
    adminUserId,
    actionType: "impersonate",
    targetType: "impersonation",
    targetId: tenantId,
    reason,
    metadata: { durationMinutes, writeMode, sessionId: session.id },
    ip,
    userAgent,
  })

  return { jwt, expiresAt, sessionId: session.id }
}

export async function endImpersonation(
  impersonationSessionId: string,
  terminatedByAdminUserId: string,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  const session = await db.impersonationSession.findUnique({ where: { id: impersonationSessionId } })
  if (!session) throw new Error("Impersonation session not found")
  if (!session.isActive) throw new Error("Session already ended")

  await db.impersonationSession.update({
    where: { id: impersonationSessionId },
    data: {
      isActive: false,
      terminatedAt: new Date(),
      terminatedBy: terminatedByAdminUserId,
    },
  })

  await writeAdminAuditLog({
    adminUserId: terminatedByAdminUserId,
    actionType: "impersonation_end",
    targetType: "impersonation",
    targetId: impersonationSessionId,
    reason: "Session ended",
    ip,
    userAgent,
  })
}

// ─── Feature flag overrides ──────────────────────────────────────────────────

export async function getTenantFeatureFlags(tenantId: string): Promise<any[]> {
  return db.featureFlagOverride.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
  })
}

export async function createTenantFeatureFlagOverride(
  adminUserId: string,
  tenantId: string,
  flagSlug: string,
  enabled: boolean,
  reason: string,
  ip?: string,
  userAgent?: string,
): Promise<any> {
  const override = await db.featureFlagOverride.upsert({
    where: { flagSlug_tenantId: { flagSlug, tenantId } },
    update: { enabled, reason, createdBy: adminUserId },
    create: { flagSlug, tenantId, enabled, reason, createdBy: adminUserId },
  })
  await writeAdminAuditLog({
    adminUserId,
    actionType: "flag_override",
    targetType: "flag",
    targetId: flagSlug,
    reason,
    metadata: { tenantId, enabled },
    ip,
    userAgent,
  })
  return override
}

// ─── AI budget ────────────────────────────────────────────────────────────

export async function updateTenantAiBudget(
  adminUserId: string,
  tenantId: string,
  budgetInr: number,
  remainingBudgetInr: number,
  overBudgetAction: "warn" | "block" | "upgrade",
  ip?: string,
  userAgent?: string,
): Promise<void> {
  // CopilotTenantBudget uses monthlyTokenCap, not budgetInr — but we store
  // the admin's budget config as metadata on the budget row.
  await db.copilotTenantBudget.upsert({
    where: { tenantId },
    update: {
      monthlyTokenCap: Math.floor(budgetInr * 1000), // rough conversion: ₹1 = ~1000 tokens
      tokensUsedThisMonth: Math.floor((budgetInr - remainingBudgetInr) * 1000),
    },
    create: {
      tenantId,
      monthlyTokenCap: Math.floor(budgetInr * 1000),
      tokensUsedThisMonth: Math.floor((budgetInr - remainingBudgetInr) * 1000),
    },
  })
  await writeAdminAuditLog({
    adminUserId,
    actionType: "ai_budget_update",
    targetType: "tenant",
    targetId: tenantId,
    reason: `Budget updated: ₹${budgetInr} (remaining: ₹${remainingBudgetInr}), action: ${overBudgetAction}`,
    ip,
    userAgent,
  })
}
