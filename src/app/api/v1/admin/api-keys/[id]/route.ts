import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getKeyDetail, updateKeyLimits, revokeKey } from "@/lib/admin/zai-key-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const { id } = await params
  const detail = await getKeyDetail(id)
  if (!detail) return adminErrorResponse("Key not found", 404)
  return adminJson({ apiKey: detail })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { await updateKeyLimits(ctx, id, body); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { await revokeKey(ctx, id, body.reason || "Revoked via admin panel"); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
