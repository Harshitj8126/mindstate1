import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPendingInvites, revokeInvite } from "@/lib/team-service"

// GET /api/v1/team/invites
//
// Lists all pending invites for the tenant. Owner-only — invite details
// (email, role, scope) are sensitive.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can list invites", 403)
  }
  const invites = await listPendingInvites(ctx.tenant.id)
  return json({ invites })
}

// DELETE /api/v1/team/invites?inviteId=...
//
// Revokes a pending invite — marks it as expired. The token becomes
// invalid; the invitee can no longer accept it. Idempotent.
export async function DELETE(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can revoke invites", 403)
  }
  const inviteId = req.nextUrl.searchParams.get("inviteId")
  if (!inviteId) return errorResponse("inviteId query parameter is required", 400)
  try {
    await revokeInvite(ctx.tenant.id, inviteId)
    return json({ ok: true })
  } catch (e: any) {
    if (e.message?.includes("not found")) return errorResponse(e.message, 404)
    return errorResponse(e.message || "Failed to revoke invite", 400)
  }
}
