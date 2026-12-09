import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getTeamMember, editTeamMember } from "@/lib/admin/team-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "read")
  const { id } = await params
  const member = await getTeamMember(id)
  if (!member) return adminErrorResponse("Team member not found", 404)
  return adminJson({ member })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await editTeamMember(ctx.adminUser.id, id, body, ctx.ip, ctx.userAgent)
    return adminJson({ member: updated })
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
