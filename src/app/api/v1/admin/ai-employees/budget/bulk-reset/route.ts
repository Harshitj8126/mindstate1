import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { bulkResetBudgets } from "@/lib/admin/ai-employee-admin-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "ai_employees", "write")
  const result = await bulkResetBudgets(ctx)
  return adminJson(result)
}
