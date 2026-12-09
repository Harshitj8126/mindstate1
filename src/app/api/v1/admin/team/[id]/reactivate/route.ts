// src/app/api/v1/admin/team/[id]/reactivate/route.ts
// POST — reactivate a deactivated admin team member.

import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"
import { db } from "@/lib/db"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")

  const { id } = await params
  const target = await db.adminUser.findUnique({ where: { id } })
  if (!target) return adminErrorResponse("Team member not found", 404)
  if (target.isActive) return adminErrorResponse("Already active", 400)

  await db.adminUser.update({ where: { id }, data: { isActive: true } })

  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id,
    actionType: "team_reactivate",
    targetType: "team",
    targetId: id,
    reason: `Reactivated ${target.email}`,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  })

  return adminJson({ ok: true })
}
