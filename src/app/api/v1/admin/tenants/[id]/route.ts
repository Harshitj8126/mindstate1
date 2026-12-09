import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getTenant } from "@/lib/admin/tenant-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "tenants", "read")
  const { id } = await params
  try {
    const tenant = await getTenant(id)
    return adminJson({ tenant })
  } catch (e: any) {
    return adminErrorResponse(e.message, 404)
  }
}
