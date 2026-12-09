import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getCertInIncidents } from "@/lib/admin/compliance-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "compliance", "read")
  const sp = req.nextUrl.searchParams
  const result = await getCertInIncidents({
    severity: sp.get("severity") || undefined,
    status: sp.get("status") || undefined,
    fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : undefined,
    toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
