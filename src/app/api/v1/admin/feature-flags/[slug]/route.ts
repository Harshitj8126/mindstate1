import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getFlagDetail, deleteFlag } from "@/lib/admin/feature-flag-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "feature_flags", "read")
  const { slug } = await params
  const detail = await getFlagDetail(slug)
  return adminJson({ detail })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "feature_flags", "write")
  const { slug } = await params
  try { await deleteFlag(ctx, slug); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
