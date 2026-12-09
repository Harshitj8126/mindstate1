import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listTenants } from "@/lib/admin/tenant-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "tenants", "read")
  const sp = req.nextUrl.searchParams
  const result = await listTenants({
    businessType: sp.get("businessType") || undefined,
    planTier: sp.get("planTier") || undefined,
    status: sp.get("status") || undefined,
    profileComplete: sp.get("profileComplete") === "true" ? true : sp.get("profileComplete") === "false" ? false : undefined,
    search: sp.get("search") || undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
