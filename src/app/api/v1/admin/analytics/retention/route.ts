import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { retention } from "@/lib/admin/analytics-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "analytics", "read")
  const sp = req.nextUrl.searchParams
  const result = await retention({ cohortMonth: sp.get("cohortMonth") || new Date().toISOString().slice(0, 7), vertical: sp.get("vertical") || undefined, planTier: sp.get("planTier") || undefined })
  return adminJson(result)
}
