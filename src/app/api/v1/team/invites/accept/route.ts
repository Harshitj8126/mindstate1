import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { json, errorResponse } from "@/lib/api-helpers"
import { hashPassword, generateToken, signToken } from "@/lib/auth"
import { setAuthCookie } from "@/lib/api-helpers"
import { NextResponse } from "next/server"

// POST /api/v1/team/invites/accept
// Body: { token, name, password }
//
// Accepts a pending invite + creates a new User row with the role + scope
// the owner picked at invite time. Sets the auth cookie so the new teammate
// is logged in immediately.
//
// Phase 2 frontend: the auth-view shows the accept-invite form when the URL
// has `?invite=<token>` (Phase 2 frontend doesn't ship the full accept-invite
// flow — the owner just copies the URL; acceptance will be wired in Phase 3).
// The backend endpoint is in place so the flow works end-to-end the moment
// the frontend ships.

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  if (!body.token || typeof body.token !== "string") {
    return errorResponse("token is required", 400)
  }
  if (!body.password || typeof body.password !== "string" || body.password.length < 6) {
    return errorResponse("password (min 6 chars) is required", 400)
  }
  if (!body.name || typeof body.name !== "string") {
    return errorResponse("name is required", 400)
  }

  const invite = await db.teamInvite.findUnique({
    where: { token: body.token },
  })
  if (!invite || invite.status !== "pending") {
    return errorResponse("This invite is no longer valid", 404)
  }
  if (invite.expiresAt < new Date()) {
    await db.teamInvite.update({ where: { id: invite.id }, data: { status: "expired" } })
    return errorResponse("This invite has expired. Ask the owner to resend it.", 410)
  }
  // Email uniqueness — the invite was created in this tenant, so the email
  // shouldn't already have a user in any tenant. If it does (e.g. a teammate
  // already accepted + then the invite was resent), reject.
  const existingUser = await db.user.findUnique({ where: { email: invite.email } })
  if (existingUser) {
    return errorResponse("This email is already registered. Log in instead.", 409)
  }

  const hashedPassword = hashPassword(body.password)
  const user = await db.user.create({
    data: {
      tenantId: invite.tenantId,
      email: invite.email,
      name: body.name.trim(),
      role: invite.role,
      scope: invite.scope,
      hashedPassword,
      isActive: true,
      invitedBy: invite.invitedBy,
      invitedAt: invite.createdAt,
      lastLogin: new Date(),
    },
  })
  await db.teamInvite.update({
    where: { id: invite.id },
    data: { status: "accepted", acceptedAt: new Date(), acceptedByUserId: user.id },
  })

  // Sign + set the auth cookie so the new teammate is logged in.
  const token = signToken({
    userId: user.id,
    tenantId: user.tenantId,
    email: user.email,
    role: user.role,
  })
  const res = NextResponse.json({
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
  })
  return setAuthCookie(res, token)
}
