import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listAllGrievances } from "@/lib/grievance-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "grievances", "read")
  const sp = req.nextUrl.searchParams
  const result = await listAllGrievances({
    tenantId: sp.get("tenantId") || undefined,
    status: sp.get("status") || undefined,
    escalated: sp.get("escalated") === "true" ? true : undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
