import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getCostBreakdown, getUsageByTenant } from "@/lib/admin/zai-key-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const sp = req.nextUrl.searchParams
  const fromDate = sp.get("fromDate") ? new Date(sp.get("fromDate")!) : new Date(Date.now() - 30 * 86400000)
  const toDate = sp.get("toDate") ? new Date(sp.get("toDate")!) : new Date()
  if ("usage-by-endpoint" === "usage-by-tenant") {
    const result = await getUsageByTenant(sp.get("tenantId") || "", { fromDate, toDate })
    return adminJson(result)
  }
  const result = await getCostBreakdown({ tenantId: sp.get("tenantId") || undefined, fromDate, toDate, groupBy: "endpoint" })
  return adminJson(result)
}
