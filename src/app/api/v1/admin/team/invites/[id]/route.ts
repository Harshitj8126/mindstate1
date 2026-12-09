// src/app/api/v1/admin/team/invites/[id]/route.ts
// DELETE — revoke a pending admin invite. Marks it as expired; the magic-link becomes invalid.

import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"
import { db } from "@/lib/db"

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")

  const { id } = await params
  const invite = await db.teamInvite.findUnique({ where: { id } })
  if (!invite) return adminErrorResponse("Invite not found", 404)
  if (invite.status !== "pending") return adminErrorResponse("Only pending invites can be revoked", 400)

  await db.teamInvite.update({ where: { id }, data: { status: "expired" } })

  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id,
    actionType: "team_invite_revoke",
    targetType: "team",
    targetId: id,
    reason: `Revoked invite to ${invite.email}`,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  })

  return adminJson({ ok: true })
}
