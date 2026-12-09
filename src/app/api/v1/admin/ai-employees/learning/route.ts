import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getLearningLoopHealth } from "@/lib/admin/ai-employee-admin-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "read")
  const sp = req.nextUrl.searchParams
  const result = await getLearningLoopHealth({
    roleId: sp.get("roleId") || undefined,
    tenantId: sp.get("tenantId") || undefined,
    fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : new Date(Date.now() - 30 * 86400000),
    toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : new Date(),
  })
  return adminJson(result)
}
