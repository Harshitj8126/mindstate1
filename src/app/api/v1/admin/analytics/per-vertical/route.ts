import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { perVertical } from "@/lib/admin/analytics-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "analytics", "read")
  const sp = req.nextUrl.searchParams
  const result = await perVertical({ range: sp.get("range") || "30d", vertical: sp.get("vertical") || undefined })
  return adminJson(result)
}
