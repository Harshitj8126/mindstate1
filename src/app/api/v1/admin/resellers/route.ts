import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listResellers, createReseller } from "@/lib/admin/reseller-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "white_label", "read")
  const sp = req.nextUrl.searchParams
  const result = await listResellers({ status: sp.get("status") || undefined }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "white_label", "write")
  const body = await req.json().catch(() => ({}))
  const reseller = await createReseller(ctx, body)
  return adminJson({ reseller }, 201)
}
