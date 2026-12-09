// src/lib/admin/feature-flag-service.ts
// Admin Panel Phase 3 — Feature flag management.
// Note: The existing FeatureFlag model is per-tenant (tenantId + flag + enabled).
// Phase 3 admin manages FeatureFlagOverride (per-tenant overrides on top of global defaults)
// + the existing FeatureFlag (per-tenant enable/disable).

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function listFlags(filters: { enabled?: boolean; search?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  // Aggregate from FeatureFlag (per-tenant) — get unique flag slugs
  const flags = await db.featureFlag.groupBy({
    by: ["flag"],
    where: filters.enabled !== undefined ? { enabled: filters.enabled } : {},
    _count: true,
  })
  // Search filter
  const filtered = filters.search ? flags.filter(f => f.flag.includes(filters.search!)) : flags
  const rows = filtered.slice(pagination.offset, pagination.offset + pagination.limit).map(f => ({
    slug: f.flag,
    enabledCount: f._count,
    disabledCount: 0, // Computed differently for per-tenant model
    totalTenants: f._count,
  }))
  return { rows, total: filtered.length }
}

export async function getFlagDetail(slug: string): Promise<any> {
  // Get all FeatureFlag rows for this flag slug
  const flags = await db.featureFlag.findMany({
    where: { flag: slug },
  })
  // Get overrides
  const overrides = await db.featureFlagOverride.findMany({
    where: { flagSlug: slug },
  })

  return {
    slug,
    enabledCount: flags.filter(f => f.enabled).length,
    disabledCount: flags.filter(f => !f.enabled).length,
    flags,
    overrides,
  }
}

export async function enablePerTenant(adminCtx: any, slug: string, tenantId: string, enabled: boolean, reason: string): Promise<any> {
  // Update the per-tenant FeatureFlag
  const flag = await db.featureFlag.upsert({
    where: { tenantId_flag: { tenantId, flag: slug } },
    update: { enabled },
    create: { tenantId, flag: slug, enabled },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "flag_override", targetType: "flag", targetId: slug, reason, metadata: { tenantId, enabled }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return flag
}

export async function createFlagOverride(adminCtx: any, slug: string, tenantId: string, enabled: boolean, reason: string): Promise<any> {
  const override = await db.featureFlagOverride.upsert({
    where: { flagSlug_tenantId: { flagSlug: slug, tenantId } },
    update: { enabled, reason, createdBy: adminCtx.adminUserId },
    create: { flagSlug: slug, tenantId, enabled, reason, createdBy: adminCtx.adminUserId },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "flag_override", targetType: "flag", targetId: slug, reason, metadata: { tenantId, enabled }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return override
}

export async function killSwitch(adminCtx: any, slug: string): Promise<{ affectedCount: number }> {
  // Disable the flag for all tenants
  const result = await db.featureFlag.updateMany({ where: { flag: slug }, data: { enabled: false } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "flag_kill", targetType: "flag", targetId: slug, reason: `Kill switch activated for ${slug}`, metadata: { affectedCount: result.count }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { affectedCount: result.count }
}

export async function enableForAll(adminCtx: any, slug: string): Promise<{ affectedCount: number }> {
  const result = await db.featureFlag.updateMany({ where: { flag: slug }, data: { enabled: true } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "flag_enable_all", targetType: "flag", targetId: slug, reason: `Enabled ${slug} for all tenants`, metadata: { affectedCount: result.count }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return { affectedCount: result.count }
}

export async function deleteFlag(adminCtx: any, slug: string): Promise<void> {
  // Check usage
  const count = await db.featureFlag.count({ where: { flag: slug, enabled: true } })
  if (count > 0) throw new Error(`Cannot delete flag ${slug}: ${count} tenants have it enabled`)
  await db.featureFlag.deleteMany({ where: { flag: slug } })
  await db.featureFlagOverride.deleteMany({ where: { flagSlug: slug } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "flag_delete", targetType: "flag", targetId: slug, reason: `Deleted flag ${slug}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function getFlagAnalytics(slug: string): Promise<any> {
  const enabledCount = await db.featureFlag.count({ where: { flag: slug, enabled: true } })
  const disabledCount = await db.featureFlag.count({ where: { flag: slug, enabled: false } })
  const overrideCount = await db.featureFlagOverride.count({ where: { flagSlug: slug } })
  return {
    slug,
    enabledCount,
    disabledCount,
    overrideCount,
    totalTenants: enabledCount + disabledCount,
    adoptionRate: enabledCount + disabledCount > 0 ? Math.round((enabledCount / (enabledCount + disabledCount)) * 100) : 0,
  }
}
