import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getOnboardingDetail } from "@/lib/admin/onboarding-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "onboarding", "read")
  const { tenantId } = await params
  const detail = await getOnboardingDetail(tenantId)
  return adminJson({ detail })
}
