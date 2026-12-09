import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "settings", "read")
  // Return global admin settings (Phase 5 will store in SystemSetting model)
  return adminJson({
    retention: { financialYears: 7, generalYears: 3, conversationYears: 3 },
    alertRules: { errorRateThreshold: 5, aiCostThreshold: 80, slaBreachThreshold: 1 },
    onCall: { primary: null, secondary: null, weekStart: new Date().toISOString().slice(0, 10) },
  })
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "settings", "write")
  const body = await req.json().catch(() => ({}))
  // Phase 5 will persist to SystemSetting model
  return adminJson({ success: true, settings: body })
}
