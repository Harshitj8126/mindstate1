import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listTeamMembers, inviteTeamMember } from "@/lib/admin/team-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "read")
  const sp = req.nextUrl.searchParams
  const result = await listTeamMembers({
    role: sp.get("role") || undefined,
    isActive: sp.get("isActive") === "true" ? true : sp.get("isActive") === "false" ? false : undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")
  const body = await req.json().catch(() => ({}))
  try {
    const invite = await inviteTeamMember(ctx.adminUser.id, body.email, body.role, body.scope, body.personalNote, ctx.ip, ctx.userAgent)
    return adminJson({ invite }, 201)
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
