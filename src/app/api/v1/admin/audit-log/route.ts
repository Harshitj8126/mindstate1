import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { queryAdminAuditLog } from "@/lib/admin/audit-log-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "audit_log", "read")
  const sp = req.nextUrl.searchParams
  const result = await queryAdminAuditLog({
    adminUserId: sp.get("adminUserId") || undefined,
    actionType: sp.get("actionType") || undefined,
    targetType: sp.get("targetType") || undefined,
    targetId: sp.get("targetId") || undefined,
    ip: sp.get("ip") || undefined,
    fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : undefined,
    toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : undefined,
  }, { limit: Number(sp.get("limit") || 100), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
