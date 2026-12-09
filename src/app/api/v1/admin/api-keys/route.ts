import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listKeys, provisionKey } from "@/lib/admin/zai-key-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const sp = req.nextUrl.searchParams
  const result = await listKeys({
    tenantId: sp.get("tenantId") || undefined,
    status: sp.get("status") || undefined,
    minQuotaUsage: sp.get("minQuotaUsage") ? Number(sp.get("minQuotaUsage")) : undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "write")
  const body = await req.json().catch(() => ({}))
  try { const result = await provisionKey(body.tenantId, body, ctx); return adminJson(result, 201) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
