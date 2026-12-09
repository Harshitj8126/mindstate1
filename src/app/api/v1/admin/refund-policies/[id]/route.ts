// Admin refund policy detail + update + delete
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { updateRefundPolicy, deleteRefundPolicy } from "@/lib/refund-policy-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "refund_policies", "read")
  const { id } = await params
  const policy = await db.refundPolicy.findUnique({ where: { id } })
  if (!policy) return adminErrorResponse("Policy not found", 404)
  return adminJson({ policy })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "refund_policies", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const policy = await db.refundPolicy.findUnique({ where: { id } })
  if (!policy) return adminErrorResponse("Policy not found", 404)
  try {
    const updated = await updateRefundPolicy(policy.tenantId, id, body)
    return adminJson({ policy: updated })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "refund_policies", "write")
  const { id } = await params
  const policy = await db.refundPolicy.findUnique({ where: { id } })
  if (!policy) return adminErrorResponse("Policy not found", 404)
  try {
    await deleteRefundPolicy(policy.tenantId, id)
    return adminJson({ ok: true })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
