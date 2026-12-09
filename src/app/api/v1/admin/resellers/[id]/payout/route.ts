import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { revenueSharePayouts } from "@/lib/admin/reseller-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "white_label", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { const result = await revenueSharePayouts(ctx, id, body.month || new Date().toISOString().slice(0, 7)); return adminJson(result) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
