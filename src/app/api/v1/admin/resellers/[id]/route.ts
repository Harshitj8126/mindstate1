import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getResellerDetail, updateReseller } from "@/lib/admin/reseller-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "white_label", "read")
  const { id } = await params
  const detail = await getResellerDetail(id)
  if (!detail) return adminErrorResponse("Reseller not found", 404)
  return adminJson({ reseller: detail })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "white_label", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  await updateReseller(ctx, id, body)
  return adminJson({ success: true })
}
