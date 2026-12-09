import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { isOwner } from "@/lib/inbox-service"

// DELETE /api/v1/team/invites/[id] — revoke a pending invite. Owner-only.
//   Marks the invite as "expired" so the magic-link can no longer be used.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isOwner(ctx)) return errorResponse("Only the owner can revoke invites", 403)
  const { id } = await params

  const invite = await db.teamInvite.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!invite) return errorResponse("Invite not found", 404)
  if (invite.status !== "pending") return errorResponse("Invite is no longer pending", 400)

  await db.teamInvite.update({
    where: { id },
    data: { status: "expired" },
  })
  return json({ ok: true })
}

// POST /api/v1/team/invites/[id]/resend — generate a new token + extend the
// expiry. Useful when an invite is about to expire or the URL was lost.
// Owner-only.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (!isOwner(ctx)) return errorResponse("Only the owner can resend invites", 403)
  const { id } = await params

  const invite = await db.teamInvite.findFirst({
    where: { id, tenantId: ctx.tenant.id, status: "pending" },
  })
  if (!invite) return errorResponse("Pending invite not found", 404)

  // Re-generate the token + extend expiry to 7 days from now.
  const { generateToken } = await import("@/lib/auth")
  const newToken = generateToken()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  await db.teamInvite.update({
    where: { id },
    data: { token: newToken, expiresAt },
  })
  const origin = req.nextUrl.origin
  return json({
    inviteUrl: `${origin}/?invite=${newToken}`,
    expiresAt: expiresAt.toISOString(),
  })
}
