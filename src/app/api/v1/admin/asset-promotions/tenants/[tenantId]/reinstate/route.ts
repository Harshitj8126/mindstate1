import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { reinstateTenant } from "@/lib/admin/asset-promo-admin-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "asset_promos", "write")
  const { tenantId } = await params
  const body = await req.json().catch(() => ({}))
  try { await reinstateTenant(ctx, tenantId, body.reason || "Admin action"); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
