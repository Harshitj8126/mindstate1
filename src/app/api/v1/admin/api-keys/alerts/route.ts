import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listAlerts } from "@/lib/admin/zai-key-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const sp = req.nextUrl.searchParams
  const result = await listAlerts({
    apiKeyId: sp.get("apiKeyId") || undefined, tenantId: sp.get("tenantId") || undefined,
    alertType: sp.get("alertType") || undefined, severity: sp.get("severity") || undefined, status: sp.get("status") || undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
