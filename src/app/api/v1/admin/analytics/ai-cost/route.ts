import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { aiCost } from "@/lib/admin/analytics-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "analytics", "read")
  const sp = req.nextUrl.searchParams
  const result = await aiCost({ range: sp.get("range") || "30d", groupBy: sp.get("groupBy") || "role" })
  return adminJson(result)
}
