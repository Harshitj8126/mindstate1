import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { updateTenantAiBudget } from "@/lib/admin/tenant-service"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "tenants", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    await updateTenantAiBudget(ctx.adminUser.id, id, body.budgetInr, body.remainingBudgetInr, body.overBudgetAction || "warn", ctx.ip, ctx.userAgent)
    return adminJson({ success: true })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
