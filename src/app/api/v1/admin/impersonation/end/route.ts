import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { endImpersonation } from "@/lib/admin/tenant-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "impersonation", "write")
  const body = await req.json().catch(() => ({}))
  try {
    await endImpersonation(body.sessionId, ctx.adminUser.id, ctx.ip, ctx.userAgent)
    return adminJson({ success: true })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
