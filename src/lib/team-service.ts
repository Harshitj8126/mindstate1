// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — TEAM COLLABORATION SERVICE
//
// Invite / accept / list / update / remove teammates for a tenant. The User
// model carries an optional `scope` JSON that controls which channels +
// labels the teammate can see, whether phone numbers are masked, and which
// inbox capabilities they have (send replies, manage team, bulk actions).
//
// Phase 2 contract:
//   - inviteTeammate returns the invite token + a shareable signup link.
//     Phase 2 does NOT send email — the owner shares the link manually
//     (DMs, Slack, etc.).
//   - acceptInvite validates the token + 7-day expiry, creates a new User
//     with the tenantId + role + scope from the invite, marks the invite
//     accepted, and returns the new user. The HTTP route signs a JWT and sets
//     the auth cookie.
//   - removeTeammate is a SOFT DELETE — sets isActive=false. The User row
//     stays so message attribution + private note authorship is preserved.
//
// The scope JSON shape is the same as UserScope in api-helpers.ts:
//   {
//     allowedChannelIds: string[] | null,  // null = all channels
//     allowedLabelIds:   string[] | null,  // null = all labels
//     maskPhoneNumbers:  boolean,
//     canSendReplies:    boolean,           // default true
//     canManageTeam:     boolean,           // default false
//     canUseBulkActions: boolean            // default true
//   }
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { hashPassword, generateToken } from "./auth"
import type { UserScope } from "./api-helpers"
import { checkTeamSeatsLimit } from "./usage-service-v2"

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

export interface Teammate {
  id: string
  email: string
  name: string | null
  role: string
  isActive: boolean
  scope: UserScope | null
  invitedBy: string | null
  invitedAt: string | null
  createdAt: string
  lastLogin: string | null
  // Phase 9: Admin Console
  availability: "available" | "away" // default "available"
  tokensInvalidAt: string | null // ISO string; if set, tokens issued before this are invalid
}

function toTeammate(u: any): Teammate {
  let scope: UserScope | null = null
  if (u.scope) {
    try {
      const parsed = JSON.parse(u.scope)
      scope = {
        allowedChannelIds: Array.isArray(parsed.allowedChannelIds) ? parsed.allowedChannelIds : null,
        allowedLabelIds: Array.isArray(parsed.allowedLabelIds) ? parsed.allowedLabelIds : null,
        maskPhoneNumbers: !!parsed.maskPhoneNumbers,
        canSendReplies: parsed.canSendReplies !== false,
        canManageTeam: !!parsed.canManageTeam,
        canUseBulkActions: parsed.canUseBulkActions !== false,
      }
    } catch {
      scope = null
    }
  }
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    isActive: u.isActive,
    scope,
    invitedBy: u.invitedBy,
    invitedAt: u.invitedAt ? u.invitedAt.toISOString() : null,
    createdAt: u.createdAt.toISOString(),
    lastLogin: u.lastLogin ? u.lastLogin.toISOString() : null,
    availability: (u.availability === "away" ? "away" : "available"),
    tokensInvalidAt: u.tokensInvalidAt ? u.tokensInvalidAt.toISOString() : null,
  }
}

// ─── Invite a teammate ─────────────────────────────────────────────────────
// Creates a TeamInvite with a unique token + 7-day expiry. Returns the token
// (the route builds the shareable URL). Does NOT send an email — Phase 2
// returns the link for the owner to share manually.
//
// Pre-conditions (enforced by the route):
//   - caller is the tenant owner
//   - email is not already a teammate OR pending invite for this tenant
export async function inviteTeammate(
  tenantId: string,
  invitedBy: string,
  data: { email: string; role: string; scope?: UserScope | null }
): Promise<{ invite: { id: string; token: string; email: string; role: string; expiresAt: string } }> {
  const email = data.email.trim().toLowerCase()
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error("Valid email is required")
  }
  if (!["owner", "admin", "viewer"].includes(data.role)) {
    throw new Error("Invalid role — must be owner|admin|viewer")
  }
  // Reject if there's already an active user with this email — they're already
  // a teammate (any tenant). User.email is globally unique.
  const existingUser = await db.user.findUnique({ where: { email } })
  if (existingUser) {
    throw new Error("A user with this email already exists")
  }
  // Reject if there's already a PENDING invite for this email in this tenant.
  const existingPending = await db.teamInvite.findFirst({
    where: { tenantId, email, status: "pending" },
  })
  if (existingPending) {
    throw new Error("A pending invite already exists for this email — revoke it first")
  }

  // Phase 9: pre-flight team-seats limit check. The invite, once accepted,
  // adds a new active User — so we check that there's room for one more
  // under the tenant's plan + active add-ons. If not, the invite is
  // rejected with a clear error (the owner needs to buy more seats or
  // upgrade). Never a silent failure.
  const seatsCheck = await checkTeamSeatsLimit(tenantId, 1)
  if (!seatsCheck.ok) {
    throw new Error(seatsCheck.message || "Team seat limit reached")
  }

  const token = generateToken()
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS)
  const scopeJson = data.scope ? JSON.stringify(data.scope) : null

  const invite = await db.teamInvite.create({
    data: {
      tenantId,
      email,
      role: data.role,
      scope: scopeJson,
      invitedBy,
      token,
      expiresAt,
      status: "pending",
    },
  })

  return {
    invite: {
      id: invite.id,
      token: invite.token,
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt.toISOString(),
    },
  }
}

// ─── Accept an invite ─────────────────────────────────────────────────────
// Validates the token + 7-day expiry, creates a new User with the tenantId +
// role + scope from the invite, marks the invite accepted. Returns the new
// user. The HTTP route signs a JWT and sets the auth cookie — this function
// is purely the data layer.
export async function acceptInvite(
  token: string,
  data: { name: string; password: string }
): Promise<{
  user: { id: string; email: string; name: string; role: string; tenantId: string }
  invite: { id: string; acceptedAt: string }
}> {
  const invite = await db.teamInvite.findUnique({ where: { token } })
  if (!invite) throw new Error("Invalid invite token")
  if (invite.status !== "pending") throw new Error(`Invite already ${invite.status}`)
  if (invite.expiresAt.getTime() < Date.now()) {
    // Auto-mark expired so the list of pending invites stays clean.
    await db.teamInvite.update({ where: { id: invite.id }, data: { status: "expired" } })
    throw new Error("Invite has expired")
  }

  const name = (data.name || "").trim()
  if (!name) throw new Error("Name is required")
  if (!data.password || data.password.length < 6) {
    throw new Error("Password must be at least 6 characters")
  }

  // Re-check email uniqueness — a signup race could have happened between
  // invite creation and acceptance.
  const existing = await db.user.findUnique({ where: { email: invite.email } })
  if (existing) throw new Error("A user with this email already exists")

  const hashedPassword = hashPassword(data.password)

  // Create the user with the role + scope from the invite.
  const user = await db.user.create({
    data: {
      tenantId: invite.tenantId,
      email: invite.email,
      name,
      hashedPassword,
      role: invite.role,
      scope: invite.scope, // nullable string JSON
      invitedBy: invite.invitedBy,
      invitedAt: new Date(),
      isActive: true,
    },
  })

  // Mark the invite accepted.
  const updatedInvite = await db.teamInvite.update({
    where: { id: invite.id },
    data: {
      status: "accepted",
      acceptedAt: new Date(),
      acceptedByUserId: user.id,
    },
  })

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name || "",
      role: user.role,
      tenantId: user.tenantId,
    },
    invite: {
      id: updatedInvite.id,
      acceptedAt: updatedInvite.acceptedAt!.toISOString(),
    },
  }
}

// ─── List teammates ───────────────────────────────────────────────────────
// Lists all users for the tenant (active + inactive) with role + scope.
// The route filters out the password — we never select it.
export async function listTeammates(tenantId: string): Promise<Teammate[]> {
  const users = await db.user.findMany({
    where: { tenantId },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isActive: true,
      scope: true,
      invitedBy: true,
      invitedAt: true,
      createdAt: true,
      lastLogin: true,
      // Phase 9: Admin Console — availability + instant-revoke timestamp
      availability: true,
      tokensInvalidAt: true,
    },
  })
  return users.map(toTeammate)
}

// ─── Update a teammate ────────────────────────────────────────────────────
// Updates name / role / scope / isActive. Only the owner can do this — the
// route enforces that.
//
// Phase 9: when the owner reduces a teammate's scope or sets isActive=false,
// we ALSO call invalidateUserSessions() so the change takes effect on the
// teammate's next API call (instant revoke of any open browser session).
export async function updateTeammate(
  tenantId: string,
  userId: string,
  data: {
    name?: string
    role?: string
    scope?: UserScope | null
    isActive?: boolean
  }
): Promise<Teammate> {
  const existing = await db.user.findFirst({
    where: { id: userId, tenantId },
    select: { id: true, role: true, scope: true, isActive: true },
  })
  if (!existing) throw new Error("Teammate not found")

  const updateData: any = {}
  if (typeof data.name === "string" && data.name.trim()) updateData.name = data.name.trim()
  if (data.role !== undefined) {
    if (!["owner", "admin", "viewer"].includes(data.role)) {
      throw new Error("Invalid role")
    }
    updateData.role = data.role
  }
  if (data.scope !== undefined) {
    // null scope = no restriction (owner-equivalent). Non-null = full UserScope.
    updateData.scope = data.scope === null ? null : JSON.stringify(data.scope)
  }
  if (data.isActive !== undefined) {
    updateData.isActive = !!data.isActive
  }

  const updated = await db.user.update({
    where: { id: userId },
    data: updateData,
    select: {
      id: true, email: true, name: true, role: true, isActive: true,
      scope: true, invitedBy: true, invitedAt: true, createdAt: true, lastLogin: true,
      availability: true, tokensInvalidAt: true,
    },
  })

  // Phase 9: instant session revocation when the teammate's effective
  // permissions are reduced. We invalidate tokens on:
  //   - deactivation (isActive=false)
  //   - role downgrade to viewer (was admin/owner)
  //   - scope tightening (non-null scope that's narrower than before, OR
  //     scope change from null → non-null)
  // We do NOT invalidate on role upgrade or scope loosening — the teammate
  // just gets more access on their next API call.
  let shouldRevoke = false
  if (data.isActive === false && existing.isActive === true) shouldRevoke = true
  if (data.role === "viewer" && existing.role !== "viewer") shouldRevoke = true
  if (data.scope !== undefined) {
    const wasNull = !existing.scope
    const isNowNull = data.scope === null
    if (wasNull && !isNowNull) shouldRevoke = true // tightening from owner-equivalent to scoped
    if (!wasNull && !isNowNull && JSON.stringify(data.scope) !== existing.scope) {
      shouldRevoke = true // scope shape changed — defensive, always revoke to be safe
    }
  }
  if (shouldRevoke) {
    await db.user.update({
      where: { id: userId },
      data: { tokensInvalidAt: new Date() },
    })
  }

  return toTeammate(updated)
}

// ─── Remove a teammate (soft delete) ──────────────────────────────────────
// Sets isActive=false AND invalidates all their open sessions (Phase 9).
// Does NOT delete the User row — message attribution, private note
// authorship, assignment history all rely on the User row existing.
// Soft-deleted users cannot make API calls (getAuthContext returns null for
// isActive=false). The tokensInvalidAt timestamp is a backup belt — even if
// a race somehow keeps isActive=true, the tokens are still rejected.
export async function removeTeammate(tenantId: string, userId: string): Promise<{ ok: true }> {
  const existing = await db.user.findFirst({
    where: { id: userId, tenantId },
    select: { id: true, role: true },
  })
  if (!existing) throw new Error("Teammate not found")
  if (existing.role === "owner") throw new Error("Cannot remove the owner")

  await db.user.update({
    where: { id: userId },
    data: {
      isActive: false,
      // Phase 9: instant session revocation — any token issued before "now"
      // is rejected by getAuthContext on the teammate's next API call.
      tokensInvalidAt: new Date(),
    },
  })

  // Unassign any conversations currently assigned to this teammate so they
  // don't show a "ghost assignee" in the inbox.
  await db.conversation.updateMany({
    where: { tenantId, assignedTo: userId },
    data: { assignedTo: null, assignedAt: null, assignedBy: null },
  })

  return { ok: true }
}

// ─── Phase 9: Set a teammate's availability ──────────────────────────────
// available | away. The Phase 3 round-robin automation reads this and skips
// "away" teammates. Returns the updated teammate.
export async function setAvailability(
  tenantId: string,
  userId: string,
  availability: "available" | "away"
): Promise<Teammate> {
  const existing = await db.user.findFirst({
    where: { id: userId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Teammate not found")
  const updated = await db.user.update({
    where: { id: userId },
    data: { availability },
    select: {
      id: true, email: true, name: true, role: true, isActive: true,
      scope: true, invitedBy: true, invitedAt: true, createdAt: true, lastLogin: true,
      availability: true, tokensInvalidAt: true,
    },
  })
  return toTeammate(updated)
}

// ─── Phase 9: Invalidate all sessions for a teammate instantly ───────────
// Sets tokensInvalidAt=now() so any token issued before "now" is rejected on
// the teammate's next API call. Used by the "Revoke session" admin action
// (separate from removeTeammate / deactivate — this just kills the active
// session without changing permissions, forcing re-login).
export async function invalidateUserSessions(
  tenantId: string,
  userId: string
): Promise<{ ok: true; tokensInvalidAt: string }> {
  const existing = await db.user.findFirst({
    where: { id: userId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Teammate not found")
  const ts = new Date()
  await db.user.update({
    where: { id: userId },
    data: { tokensInvalidAt: ts },
  })
  return { ok: true, tokensInvalidAt: ts.toISOString() }
}

// ─── Get a teammate's scope ──────────────────────────────────────────────
// Returns the parsed UserScope, or null if no scope set (meaning full
// access — owner-equivalent). Useful for the route to echo to the frontend
// for client-side gating.
export async function getTeammateScope(
  tenantId: string,
  userId: string
): Promise<UserScope | null> {
  const user = await db.user.findFirst({
    where: { id: userId, tenantId },
    select: { scope: true, role: true },
  })
  if (!user) return null
  if (user.role === "owner") return null // owners have no scope restrictions
  if (!user.scope) return null
  try {
    const parsed = JSON.parse(user.scope)
    return {
      allowedChannelIds: Array.isArray(parsed.allowedChannelIds) ? parsed.allowedChannelIds : null,
      allowedLabelIds: Array.isArray(parsed.allowedLabelIds) ? parsed.allowedLabelIds : null,
      maskPhoneNumbers: !!parsed.maskPhoneNumbers,
      canSendReplies: parsed.canSendReplies !== false,
      canManageTeam: !!parsed.canManageTeam,
      canUseBulkActions: parsed.canUseBulkActions !== false,
    }
  } catch {
    return null
  }
}

// ─── List pending invites ───────────────────────────────────────────────
export interface PendingInvite {
  id: string
  email: string
  role: string
  status: string
  invitedBy: string
  invitedAt: string
  expiresAt: string
  acceptedAt: string | null
  acceptedByUserId: string | null
}

export async function listPendingInvites(tenantId: string): Promise<PendingInvite[]> {
  const invites = await db.teamInvite.findMany({
    where: { tenantId, status: "pending" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, email: true, role: true, status: true, invitedBy: true,
      createdAt: true, expiresAt: true, acceptedAt: true, acceptedByUserId: true,
    },
  })
  return invites.map((i) => ({
    id: i.id,
    email: i.email,
    role: i.role,
    status: i.status,
    invitedBy: i.invitedBy,
    invitedAt: i.createdAt.toISOString(),
    expiresAt: i.expiresAt.toISOString(),
    acceptedAt: i.acceptedAt ? i.acceptedAt.toISOString() : null,
    acceptedByUserId: i.acceptedByUserId,
  }))
}

// ─── Revoke an invite ───────────────────────────────────────────────────
// Marks a pending invite as expired. The token becomes invalid. Idempotent —
// revoking an already-expired/accepted invite is a no-op.
export async function revokeInvite(tenantId: string, inviteId: string): Promise<{ ok: true }> {
  const invite = await db.teamInvite.findFirst({
    where: { id: inviteId, tenantId },
    select: { id: true, status: true },
  })
  if (!invite) throw new Error("Invite not found")
  if (invite.status !== "pending") return { ok: true }
  await db.teamInvite.update({
    where: { id: inviteId },
    data: { status: "expired" },
  })
  return { ok: true }
}

// ─── Validate an invite token (for the signup page) ─────────────────────
// Returns the invite details if the token is valid + pending + not expired.
// Throws otherwise. Used by GET /api/v1/team/invite/[token] so the signup
// page can show "Invited by Acme Inc. as Admin" before the user accepts.
export async function validateInvite(token: string): Promise<{
  valid: true
  invite: {
    email: string
    role: string
    expiresAt: string
    tenantName: string
  }
} | { valid: false; reason: string }> {
  const invite = await db.teamInvite.findUnique({
    where: { token },
    include: { tenant: { select: { name: true } } },
  })
  if (!invite) return { valid: false, reason: "Invalid invite token" }
  if (invite.status === "accepted") return { valid: false, reason: "Invite already accepted" }
  if (invite.status === "expired" || invite.expiresAt.getTime() < Date.now()) {
    // Auto-mark expired for cleanliness
    if (invite.status === "pending") {
      await db.teamInvite.update({ where: { id: invite.id }, data: { status: "expired" } })
    }
    return { valid: false, reason: "Invite has expired" }
  }
  return {
    valid: true,
    invite: {
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt.toISOString(),
      tenantName: invite.tenant.name,
    },
  }
}
