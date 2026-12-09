import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { invalidateUserSessions } from "@/lib/team-service"

export const runtime = "nodejs"
export const maxDuration = 10

// POST /api/v1/admin/team/[id]/revoke
// Owner-only. Instantly revokes all active sessions for a teammate by
// setting `tokensInvalidAt` to now(). Any token the teammate is currently
// using is rejected on their NEXT API call (within milliseconds), forcing
// their open browser session back to the login page.
//
// This is separate from removeTeammate (soft delete) — it does NOT change
// the teammate's role/scope/isActive. It just kills their active session,
// forcing a fresh login. Useful for "I think their laptop was stolen" or
// "rotate credentials" cases without losing the teammate's account.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can revoke sessions", 403)
  }
  const { id: userId } = await params
  // Don't let the owner revoke their own current session via this endpoint
  // (they can log out the normal way) — defensive to avoid lockouts.
  if (userId === ctx.user.id) {
    return errorResponse("Use /auth/logout to end your own session", 400)
  }
  try {
    const result = await invalidateUserSessions(ctx.tenant.id, userId)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to revoke sessions", 400)
  }
}
