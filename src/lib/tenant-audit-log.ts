// src/lib/tenant-audit-log.ts
//
// Tenant-side team audit logging helper. Records team management actions
// (invite sent, accepted, revoked, role change, scope change, deactivate,
// reactivate, session revoke) performed by tenant owners/admins to the
// shared AdminAuditLog table.
//
// Schema note: AdminAuditLog.adminUserId is now nullable — null means
// "this action was performed by a tenant User (not an AdminUser)". The
// actor's userId + tenantId are stored in the metadata JSON.

import { db } from "./db"

export interface TenantTeamAuditParams {
  tenantId: string
  actorUserId: string
  actionType:
    | "tenant_team_invite"
    | "tenant_team_accept"
    | "tenant_team_revoke"
    | "tenant_team_resend"
    | "tenant_team_role_change"
    | "tenant_team_scope_change"
    | "tenant_team_deactivate"
    | "tenant_team_reactivate"
    | "tenant_team_session_revoke"
  targetType: "tenant_team"
  targetId: string
  reason: string
  metadata?: any
  ip?: string
  userAgent?: string
}

export async function writeTenantTeamAuditLog(params: TenantTeamAuditParams): Promise<void> {
  await db.adminAuditLog.create({
    data: {
      adminUserId: null, // null = tenant-side action (not an AdminUser)
      actionType: params.actionType,
      targetType: params.targetType,
      targetId: params.targetId,
      reason: params.reason,
      metadata: JSON.stringify({
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        ...(params.metadata || {}),
      }),
      ip: params.ip || null,
      userAgent: params.userAgent || null,
    },
  })
}
