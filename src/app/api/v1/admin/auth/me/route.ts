import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { getEffectivePermissions } from "@/lib/admin/rbac-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  return adminJson({
    adminUser: ctx.adminUser,
    permissions: getEffectivePermissions(ctx.adminUser),
  })
}
