// src/app/api/v1/admin/team/invites/[id]/resend/route.ts
// POST — refresh a pending invite's token + extend expiry by 7 days.

import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"
import { db } from "@/lib/db"
import { generateToken } from "@/lib/auth"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")

  const { id } = await params
  const invite = await db.teamInvite.findFirst({ where: { id, status: "pending" } })
  if (!invite) return adminErrorResponse("Pending invite not found", 404)

  const newToken = generateToken()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  await db.teamInvite.update({
    where: { id },
    data: { token: newToken, expiresAt },
  })

  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id,
    actionType: "team_invite_resend",
    targetType: "team",
    targetId: id,
    reason: `Resent invite to ${invite.email}`,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  })

  const origin = process.env.APP_ORIGIN || "http://localhost:3000"
  return adminJson({
    inviteUrl: `${origin}/admin/auth/accept-invite?token=${newToken}`,
    expiresAt: expiresAt.toISOString(),
  })
}
