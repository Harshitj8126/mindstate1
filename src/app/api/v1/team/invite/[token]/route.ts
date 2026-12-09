import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, setAuthCookie } from "@/lib/api-helpers"
import { validateInvite, acceptInvite } from "@/lib/team-service"
import { signToken } from "@/lib/auth"

// GET /api/v1/team/invite/[token]
//
// Validates an invite token + returns the invite details so the signup page
// can show "Invited by Acme Inc. as Admin" before the user enters their
// name + password. Does NOT require authentication — the invitee hasn't
// signed up yet, so they don't have a cookie.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const result = await validateInvite(token)
  if (!result.valid) {
    return errorResponse(result.reason, 410) // 410 Gone — invite is gone
  }
  return json({ valid: true, invite: result.invite })
}

// POST /api/v1/team/invite/[token]
// Body: { name, password }
//
// Accepts the invite — creates a new User with the tenantId + role + scope
// from the invite, marks the invite accepted, signs a JWT, sets the auth
// cookie. Returns the new user. Does NOT require prior authentication.
const acceptSchema = z.object({
  name: z.string().min(1, "Name is required"),
  password: z.string().min(6, "Password must be at least 6 characters"),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = acceptSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const result = await acceptInvite(token, parsed.data)
    // Sign a JWT for the new user + set the auth cookie. They're now logged
    // in + redirected to the dashboard by the frontend.
    const jwt = signToken({
      userId: result.user.id,
      tenantId: result.user.tenantId,
      email: result.user.email,
      role: result.user.role,
    })
    const res = json({
      user: result.user,
      invite: result.invite,
    })
    return setAuthCookie(res, jwt)
  } catch (e: any) {
    const msg = e.message || "Failed to accept invite"
    const status = /expired|invalid|already/i.test(msg) ? 410 : 400
    return errorResponse(msg, status)
  }
}

// Workaround for Next.js route-segment-typing — NextResponse is imported but
// unused if we only use json() helpers. The import keeps the route's typing
// consistent with the existing channel routes that use the same import.
export const _typed = NextResponse
