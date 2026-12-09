import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getRbiRefundTat } from "@/lib/admin/compliance-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "compliance", "read")
  const sp = req.nextUrl.searchParams
  const result = await getRbiRefundTat({
    fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : undefined,
    toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : undefined,
    breached: sp.get("breached") === "true" ? true : undefined,
  })
  return adminJson(result)
}
