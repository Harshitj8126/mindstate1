import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getSubscriptionDetail } from "@/lib/admin/billing-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "billing", "read")
  const { id } = await params
  const sub = await getSubscriptionDetail(id)
  if (!sub) return adminErrorResponse("Subscription not found", 404)
  return adminJson({ subscription: sub })
}
