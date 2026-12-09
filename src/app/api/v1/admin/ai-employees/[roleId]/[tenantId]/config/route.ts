import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { updateEmployeeConfig } from "@/lib/admin/ai-employee-admin-service"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ roleId: string; tenantId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "write")
  const { roleId, tenantId } = await params
  const body = await req.json().catch(() => ({}))
  try { await updateEmployeeConfig(ctx, tenantId, roleId, body); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
