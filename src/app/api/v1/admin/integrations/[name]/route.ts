import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getIntegrationDetail } from "@/lib/admin/integration-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "integrations", "read")
  const { name } = await params
  const detail = await getIntegrationDetail(name)
  return adminJson({ detail })
}
