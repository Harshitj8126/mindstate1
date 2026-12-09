import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getUsageSummary } from "@/lib/admin/zai-key-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "api_keys", "read")
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const result = await getUsageSummary(id, { fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : new Date(Date.now() - 30 * 86400000), toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : new Date() })
  return adminJson(result)
}
