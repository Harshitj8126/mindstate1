import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { exportAuditLog } from "@/lib/admin/audit-log-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "audit_log", "read")
  const body = await req.json().catch(() => ({}))
  const csv = await exportAuditLog({
    adminUserId: body.adminUserId || undefined,
    actionType: body.actionType || undefined,
    targetType: body.targetType || undefined,
    targetId: body.targetId || undefined,
    ip: body.ip || undefined,
    fromDate: body.fromDate ? new Date(body.fromDate) : undefined,
    toDate: body.toDate ? new Date(body.toDate) : undefined,
  })
  return adminJson({ csv })
}
