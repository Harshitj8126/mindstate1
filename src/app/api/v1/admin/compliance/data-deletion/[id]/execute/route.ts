import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { executeHardDelete } from "@/lib/admin/compliance-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "compliance", "write")
  const { id } = await params
  try { await executeHardDelete(ctx, id); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
