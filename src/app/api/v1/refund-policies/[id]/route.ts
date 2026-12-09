// Tenant refund policy — detail + update + delete
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getRefundPolicy, updateRefundPolicy, deleteRefundPolicy } from "@/lib/refund-policy-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const policy = await getRefundPolicy(ctx.tenant.id, id)
  if (!policy) return errorResponse("Policy not found", 404)
  return json({ policy })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
    return errorResponse("Only owner or admin can update refund policies", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const policy = await updateRefundPolicy(ctx.tenant.id, id, body)
    return json({ policy })
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
    return errorResponse("Only owner or admin can delete refund policies", 403)
  }
  const { id } = await params
  try {
    await deleteRefundPolicy(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
