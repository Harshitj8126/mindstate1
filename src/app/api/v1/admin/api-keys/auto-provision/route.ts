import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { autoProvisionOnSignup } from "@/lib/admin/zai-key-service"
import { db } from "@/lib/db"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "api_keys", "write")
  // Auto-provision for all tenants without an active key
  const tenants = await db.tenant.findMany({ where: { status: "active" }, select: { id: true } })
  let provisioned = 0
  for (const t of tenants) { try { await autoProvisionOnSignup(t.id); provisioned++ } catch {} }
  return adminJson({ provisioned, total: tenants.length })
}
