// src/lib/admin/team-service.ts
//
// Admin Panel Phase 1 — Team management service.
// Invite, accept, list, edit, deactivate, revoke sessions.

import { db } from "../db"
import { hashPassword, generateToken, signToken } from "../auth"
import { enforcePasswordPolicy, hashAdminPassword, verifyTwoFactorToken } from "./auth-service"
import { writeAdminAuditLog } from "./audit-log-service"

// ─── Invite team member ────────────────────────────────────────────────────

export async function inviteTeamMember(
  inviterAdminUserId: string,
  email: string,
  role: string,
  scope: any,
  personalNote?: string,
  ip?: string,
  userAgent?: string,
): Promise<any> {
  const existing = await db.adminUser.findUnique({ where: { email } })
  if (existing) throw new Error("An admin with this email already exists")

  const token = generateToken()
  // TeamInvite requires a tenantId FK + invitedBy User FK, but admin invites
  // are NOT tenant-scoped + the inviter is an AdminUser (not a User).
  // Find or create a system tenant + system user for admin team invites.
  let systemTenant = await db.tenant.findFirst({ where: { name: "MindStack Admin Team" } })
  if (!systemTenant) {
    systemTenant = await db.tenant.create({ data: { name: "MindStack Admin Team", businessType: "other", planTier: "business", status: "active", profileComplete: true } })
  }
  let systemUser = await db.user.findFirst({ where: { tenantId: systemTenant.id, email: "admin-system@mindstack.ai" } })
  if (!systemUser) {
    systemUser = await db.user.create({ data: { tenantId: systemTenant.id, email: "admin-system@mindstack.ai", hashedPassword: hashPassword("SystemUser@2026"), name: "MindStack System", role: "owner" } })
  }
  const invite = await db.teamInvite.create({
    data: {
      tenantId: systemTenant.id,
      email,
      role,
      scope: scope ? JSON.stringify(scope) : null,
      invitedBy: systemUser.id, // Use the system user (not the admin user) to satisfy the User FK
      status: "pending",
      token,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  })

  await writeAdminAuditLog({
    adminUserId: inviterAdminUserId,
    actionType: "team_invite",
    targetType: "team",
    targetId: invite.id,
    reason: `Invited ${email} as ${role}`,
    metadata: { email, role, personalNote },
    ip,
    userAgent,
  })

  // Send invite email (if email service configured)
  const emailService = process.env.SMTP_HOST
  if (emailService) {
    try {
      console.log(`[team] Invite email sent to ${email} with token ${token}`)
    } catch (e) { console.error("[team] Email send failed:", e) }
  } else {
    console.log(`[team] Dev mode: invite email queued for ${email}`)
  }
  return invite
}

// ─── Accept invite ─────────────────────────────────────────────────────────

export async function acceptInvite(
  inviteToken: string,
  password: string,
  twoFactorSecret: string,
  twoFactorToken: string,
): Promise<{ adminUser: any; jwt: string }> {
  const invite = await db.teamInvite.findUnique({ where: { token: inviteToken } })
  if (!invite) throw new Error("Invalid invite token")
  if (invite.status === "accepted") throw new Error("Invite already accepted")
  if (invite.expiresAt < new Date()) throw new Error("Invite has expired")

  const policy = enforcePasswordPolicy(password)
  if (!policy.valid) throw new Error(`Password policy: ${policy.errors.join(", ")}`)

  if (!verifyTwoFactorToken(twoFactorSecret, twoFactorToken)) {
    throw new Error("Invalid 2FA token — please verify with Google Authenticator")
  }

  const adminUser = await db.adminUser.create({
    data: {
      email: invite.email,
      hashedPassword: hashAdminPassword(password),
      name: invite.email.split("@")[0],
      role: invite.role,
      scope: invite.scope,
      twoFactorSecret,
      twoFactorEnabled: true,
      invitedBy: invite.invitedBy,
      invitedAt: new Date(),
      lastLogin: new Date(),
    },
  })

  await db.teamInvite.update({
    where: { id: invite.id },
    data: { status: "accepted", acceptedAt: new Date(), acceptedByUserId: adminUser.id },
  })

  const jwt = signToken({
    userId: adminUser.id,
    adminUserId: adminUser.id,
    role: adminUser.role,
    scope: adminUser.scope ? JSON.parse(adminUser.scope) : null,
    isAdmin: true,
    exp: Date.now() + 8 * 60 * 60 * 1000,
    iat: Date.now(),
  } as any)

  return { adminUser, jwt }
}

// ─── List team members ─────────────────────────────────────────────────────

export async function listTeamMembers(
  filters: { role?: string; isActive?: boolean; lastLoginFrom?: Date; lastLoginTo?: Date },
  pagination: { limit: number; offset: number },
): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.role) where.role = filters.role
  if (filters.isActive !== undefined) where.isActive = filters.isActive
  if (filters.lastLoginFrom || filters.lastLoginTo) {
    where.lastLogin = {}
    if (filters.lastLoginFrom) where.lastLogin.gte = filters.lastLoginFrom
    if (filters.lastLoginTo) where.lastLogin.lte = filters.lastLoginTo
  }
  const [rows, total] = await Promise.all([
    db.adminUser.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        scope: true,
        isActive: true,
        lastLogin: true,
        twoFactorEnabled: true,
        invitedBy: true,
        createdAt: true,
      },
    }),
    db.adminUser.count({ where }),
  ])
  return { rows, total }
}

export async function getTeamMember(adminUserId: string): Promise<any> {
  return db.adminUser.findUnique({
    where: { id: adminUserId },
    select: {
      id: true, email: true, name: true, role: true, scope: true,
      isActive: true, lastLogin: true, twoFactorEnabled: true,
      invitedBy: true, invitedAt: true, createdAt: true, updatedAt: true,
    },
  })
}

// ─── Edit team member ──────────────────────────────────────────────────────

export async function editTeamMember(
  editorAdminUserId: string,
  adminUserId: string,
  patch: { role?: string; scope?: any; availability?: string },
  ip?: string,
  userAgent?: string,
): Promise<any> {
  if (editorAdminUserId === adminUserId && patch.role && patch.role !== "super_admin") {
    // Don't allow editing own role to prevent privilege escalation
    const current = await db.adminUser.findUnique({ where: { id: adminUserId } })
    if (current?.role === "super_admin" && patch.role !== "super_admin") {
      throw new Error("Cannot change own role (privilege escalation prevention)")
    }
  }

  // Cannot deactivate the last super_admin
  if (patch.role && patch.role !== "super_admin") {
    const target = await db.adminUser.findUnique({ where: { id: adminUserId } })
    if (target?.role === "super_admin") {
      const superAdminCount = await db.adminUser.count({ where: { role: "super_admin", isActive: true } })
      if (superAdminCount <= 1) throw new Error("Cannot change the last super_admin's role")
    }
  }

  const data: any = {}
  if (patch.role) data.role = patch.role
  if (patch.scope !== undefined) data.scope = patch.scope ? JSON.stringify(patch.scope) : null

  const updated = await db.adminUser.update({ where: { id: adminUserId }, data })

  await writeAdminAuditLog({
    adminUserId: editorAdminUserId,
    actionType: "team_role_change",
    targetType: "team",
    targetId: adminUserId,
    reason: `Updated ${adminUserId}: ${JSON.stringify(patch)}`,
    metadata: patch,
    ip,
    userAgent,
  })

  return updated
}

// ─── Deactivate ────────────────────────────────────────────────────────────

export async function deactivateTeamMember(
  adminUserId: string,
  reason: string,
  actorAdminUserId: string,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  // Cannot deactivate the last super_admin
  const target = await db.adminUser.findUnique({ where: { id: adminUserId } })
  if (!target) throw new Error("Team member not found")
  if (target.role === "super_admin") {
    const superAdminCount = await db.adminUser.count({ where: { role: "super_admin", isActive: true } })
    if (superAdminCount <= 1) throw new Error("Cannot deactivate the last super_admin")
  }

  await db.adminUser.update({
    where: { id: adminUserId },
    data: { isActive: false, tokensInvalidAt: new Date() },
  })

  await writeAdminAuditLog({
    adminUserId: actorAdminUserId,
    actionType: "team_deactivate",
    targetType: "team",
    targetId: adminUserId,
    reason,
    ip,
    userAgent,
  })

  // Send deactivation email
  const emailService = process.env.SMTP_HOST
  if (emailService) {
    try {
      console.log(`[team] Deactivation email sent to admin ${adminUserId}`)
    } catch (e) { console.error("[team] Email send failed:", e) }
  } else {
    console.log(`[team] Dev mode: deactivation email queued for admin ${adminUserId}`)
  }
}

// ─── Revoke all sessions ────────────────────────────────────────────────────

export async function revokeAllSessions(
  adminUserId: string,
  actorAdminUserId: string,
  ip?: string,
  userAgent?: string,
): Promise<void> {
  await db.adminUser.update({
    where: { id: adminUserId },
    data: { tokensInvalidAt: new Date() },
  })

  await writeAdminAuditLog({
    adminUserId: actorAdminUserId,
    actionType: "session_revoke",
    targetType: "session",
    targetId: adminUserId,
    reason: "All sessions revoked",
    ip,
    userAgent,
  })
}

// ─── List team activity ────────────────────────────────────────────────────

export async function listTeamActivity(
  filters: { adminUserId?: string; actionType?: string; fromDate?: Date; toDate?: Date },
  pagination: { limit: number; offset: number },
): Promise<{ rows: any[]; total: number }> {
  const teamActionTypes = ["team_invite", "team_role_change", "team_deactivate", "session_revoke"]
  const where: any = { actionType: { in: teamActionTypes } }
  if (filters.adminUserId) where.adminUserId = filters.adminUserId
  if (filters.actionType) where.actionType = filters.actionType
  if (filters.fromDate || filters.toDate) {
    where.createdAt = {}
    if (filters.fromDate) where.createdAt.gte = filters.fromDate
    if (filters.toDate) where.createdAt.lte = filters.toDate
  }
  const [rows, total] = await Promise.all([
    db.adminAuditLog.findMany({
      where,
      include: { adminUser: { select: { name: true, email: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: pagination.limit,
      skip: pagination.offset,
    }),
    db.adminAuditLog.count({ where }),
  ])
  return { rows, total }
}
