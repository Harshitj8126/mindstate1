import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { completeStepOnBehalf } from "@/lib/admin/onboarding-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "onboarding", "write")
  const { tenantId } = await params
  const body = await req.json().catch(() => ({}))
  try { await completeStepOnBehalf(ctx, tenantId, body.step, body.consent); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
