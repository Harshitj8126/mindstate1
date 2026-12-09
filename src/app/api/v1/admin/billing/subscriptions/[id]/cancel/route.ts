import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { cancelSubscription } from "@/lib/admin/billing-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "billing", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  await cancelSubscription(ctx, id, body.reason || "No reason", body.immediate || false)
  return adminJson({ success: true })
}
