import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getEmployeeDetail } from "@/lib/admin/ai-employee-admin-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ roleId: string; tenantId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "read")
  const { roleId, tenantId } = await params
  const detail = await getEmployeeDetail(roleId, tenantId)
  return adminJson({ detail })
}
