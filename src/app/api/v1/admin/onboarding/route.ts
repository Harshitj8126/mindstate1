import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listOnboardingTenants } from "@/lib/admin/onboarding-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "onboarding", "read")
  const sp = req.nextUrl.searchParams
  const result = await listOnboardingTenants({
    businessType: sp.get("businessType") || undefined,
    completionPctMin: sp.get("completionPctMin") ? Number(sp.get("completionPctMin")) : undefined,
    assignedSpecialistId: sp.get("assignedSpecialistId") || undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}
