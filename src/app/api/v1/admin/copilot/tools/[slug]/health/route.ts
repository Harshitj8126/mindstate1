import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getToolHealth } from "@/lib/admin/copilot-tool-admin-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "copilot_tools", "read")
  const sp = req.nextUrl.searchParams
  const result = await getToolHealth({
    fromDate: sp.get("fromDate") ? new Date(sp.get("fromDate")!) : new Date(Date.now() - 30 * 86400000),
    toDate: sp.get("toDate") ? new Date(sp.get("toDate")!) : new Date(),
  })
  return adminJson(result)
}
