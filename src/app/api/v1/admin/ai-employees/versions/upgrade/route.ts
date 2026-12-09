import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "ai_employees", "write")
  const body = await req.json().catch(() => ({}))
  await writeAdminAuditLog({ adminUserId: ctx.adminUser.id, actionType: "planner_upgrade", targetType: "ai_employee", targetId: "global", reason: `Upgrading planner model to ${body.newModel} at ${body.rolloutPercent}%`, metadata: body, ip: ctx.ip, userAgent: ctx.userAgent })
  return adminJson({ success: true, message: `Planner upgrade initiated for ${body.newModel} at ${body.rolloutPercent}% rollout` })
}
