import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { changePlan } from "@/lib/admin/billing-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "billing", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const result = await changePlan(ctx, id, body.newPlan, body.prorate || false)
  return adminJson(result)
}
