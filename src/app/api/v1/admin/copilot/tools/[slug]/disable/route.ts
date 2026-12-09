import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { disableToolGlobally } from "@/lib/admin/copilot-tool-admin-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "copilot_tools", "write")
  const { slug } = await params
  const result = await disableToolGlobally(ctx, slug)
  return adminJson(result)
}
