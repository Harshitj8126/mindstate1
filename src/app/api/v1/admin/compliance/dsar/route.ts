import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listDsars } from "@/lib/admin/compliance-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "compliance", "read")
  const sp = req.nextUrl.searchParams
  const result = await listDsars({
    status: sp.get("status") || undefined,
    type: sp.get("type") || undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
