import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { impersonateTenant } from "@/lib/admin/tenant-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "impersonation", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await impersonateTenant(ctx.adminUser.id, id, body.reason, body.durationMinutes || 30, body.writeMode || false, ctx.ip, ctx.userAgent)
    return adminJson(result)
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
