import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { disableIntegration } from "@/lib/admin/integration-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "integrations", "write")
  const { name } = await params
  const result = await disableIntegration(ctx, name)
  return adminJson(result)
}
