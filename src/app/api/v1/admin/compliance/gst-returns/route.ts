import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getGstReturns } from "@/lib/admin/compliance-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "compliance", "read")
  const sp = req.nextUrl.searchParams
  const result = await getGstReturns(ctx, sp.get("period") || new Date().toISOString().slice(0, 7))
  return adminJson(result)
}
