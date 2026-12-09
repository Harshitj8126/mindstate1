import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listAllEmployees } from "@/lib/admin/ai-employee-admin-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "read")
  const sp = req.nextUrl.searchParams
  const result = await listAllEmployees({
    roleId: sp.get("roleId") || undefined,
    enabled: sp.get("enabled") === "true" ? true : undefined,
    tenantId: sp.get("tenantId") || undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
