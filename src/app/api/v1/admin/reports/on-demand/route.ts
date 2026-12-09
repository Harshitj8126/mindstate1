import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { generateOnDemandReport } from "@/lib/admin/report-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "reports", "read")
  const body = await req.json().catch(() => ({}))
  const result = await generateOnDemandReport(ctx, body)
  return adminJson(result)
}
