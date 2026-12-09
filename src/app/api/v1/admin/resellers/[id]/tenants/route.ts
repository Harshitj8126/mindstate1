import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { addResellerTenant, removeResellerTenant } from "@/lib/admin/reseller-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "white_label", "read")
  const { id } = await params
  const tenants = await db.resellerTenant.findMany({ where: { resellerId: id } })
  return adminJson({ tenants })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "white_label", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  await addResellerTenant(ctx, id, body.tenantId)
  return adminJson({ success: true })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "white_label", "write")
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const tenantId = sp.get("tenantId")
  if (!tenantId) return adminErrorResponse("tenantId required", 400)
  await removeResellerTenant(ctx, id, tenantId)
  return adminJson({ success: true })
}
