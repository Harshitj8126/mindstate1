import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { platformWide } from "@/lib/admin/analytics-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "analytics", "read")
  const sp = req.nextUrl.searchParams
  const result = await platformWide({ range: sp.get("range") || "30d", fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : undefined, toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : undefined })
  return adminJson(result)
}
