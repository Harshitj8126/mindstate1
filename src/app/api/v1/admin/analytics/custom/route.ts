import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { customReportBuilder } from "@/lib/admin/analytics-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "analytics", "read")
  const body = await req.json().catch(() => ({}))
  const result = await customReportBuilder({ metrics: body.metrics || [], dimensions: body.dimensions || [], filters: body.filters || {}, range: body.range || "30d" })
  return adminJson(result)
}
