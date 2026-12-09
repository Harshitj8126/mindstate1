import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { bulkUpdateSpendCaps } from "@/lib/admin/zai-key-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  if (ctx.adminUser.role !== "super_admin") return adminErrorResponse("Super admin only", 403)
  assertCanAccess(ctx.adminUser, "api_keys", "write")
  const body = await req.json().catch(() => ({}))
  const result = await bulkUpdateSpendCaps(ctx, body.filters || {}, body.newCapPaise || body.reason || "Bulk operation")
  return adminJson(result)
}
