// src/app/api/v1/admin/team/invite/[token]/route.ts
// GET — validate admin invite token (no auth required, the invitee hasn't signed up yet).
// Returns the invite details so the accept-invite page can render before submission.

import { NextRequest } from "next/server"
import { adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!token) return adminErrorResponse("No invite token provided", 400)

  const invite = await db.teamInvite.findUnique({ where: { token } })
  if (!invite) return adminErrorResponse("Invalid invite token", 404)
  if (invite.status === "accepted") return adminErrorResponse("Invite already accepted", 410)
  if (invite.status === "expired" || invite.expiresAt < new Date()) {
    // Auto-mark as expired if past expiry but still pending
    if (invite.status === "pending") {
      await db.teamInvite.update({ where: { id: invite.id }, data: { status: "expired" } }).catch(() => {})
    }
    return adminErrorResponse("Invite has expired", 410)
  }

  // Look up the inviter's name via the audit log (the invite was created by an
  // AdminUser, not the system user — the audit log records the actual inviter).
  const auditLog = await db.adminAuditLog.findFirst({
    where: { actionType: "team_invite", targetId: invite.id },
    select: { adminUser: { select: { name: true, email: true } } },
  })

  return adminJson({
    valid: true,
    invite: {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      scope: invite.scope ? JSON.parse(invite.scope) : null,
      expiresAt: invite.expiresAt.toISOString(),
      inviterName: auditLog?.adminUser?.name || "MindStack Admin",
      inviterEmail: auditLog?.adminUser?.email || null,
    },
  })
}
