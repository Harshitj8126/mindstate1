// Admin set policy as default
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { setDefaultRefundPolicy } from "@/lib/refund-policy-service"
import { db } from "@/lib/db"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "refund_policies", "write")
  const { id } = await params
  const policy = await db.refundPolicy.findUnique({ where: { id } })
  if (!policy) return adminErrorResponse("Policy not found", 404)
  try {
    const updated = await setDefaultRefundPolicy(policy.tenantId, id)
    return adminJson({ policy: updated })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
