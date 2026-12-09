import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { revokeAllSessions } from "@/lib/admin/team-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")
  const { id } = await params
  await revokeAllSessions(id, ctx.adminUser.id, ctx.ip, ctx.userAgent)
  return adminJson({ success: true })
}
