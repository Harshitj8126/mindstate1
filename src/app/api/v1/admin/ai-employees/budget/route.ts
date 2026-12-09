import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getBudgetEnforcement } from "@/lib/admin/ai-employee-admin-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "read")
  const sp = req.nextUrl.searchParams
  const result = await getBudgetEnforcement({
    percentUsedMin: sp.get("percentUsedMin") ? Number(sp.get("percentUsedMin")) : undefined,
    tenantId: sp.get("tenantId") || undefined,
  })
  return adminJson(result)
}
