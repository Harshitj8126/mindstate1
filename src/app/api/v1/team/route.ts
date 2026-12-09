import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, type UserScope } from "@/lib/api-helpers"
import { listTeammates, inviteTeammate } from "@/lib/team-service"
import { getTeammateScope } from "@/lib/team-service"

// GET /api/v1/team
//
// Lists all teammates (active + inactive) for the tenant. Includes the
// calling user's own scope + role so the frontend can do client-side
// gating (e.g. hide the "Invite teammate" button for non-owners).
//
// Any authenticated teammate can list teammates — they need to know who
// to assign to. The owner-only gate is on the POST (invite).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const teammates = await listTeammates(ctx.tenant.id)
  return json({
    teammates,
    // Echo the calling user's info for the frontend.
    me: {
      id: ctx.user.id,
      role: ctx.user.role,
      scope: ctx.user.scope,
    },
  })
}

// POST /api/v1/team
// Body: { email, role, scope? }
//
// Invites a new teammate. Owner-only. Creates a TeamInvite with a unique
// token + 7-day expiry. Returns the token + a shareable URL the owner can
// DM/email/Slack to the invitee. Phase 2 does NOT send an email — the link
// is shared manually.
const scopeSchema = z.object({
  allowedChannelIds: z.array(z.string()).nullable().optional(),
  allowedLabelIds: z.array(z.string()).nullable().optional(),
  maskPhoneNumbers: z.boolean().optional(),
  canSendReplies: z.boolean().optional(),
  canManageTeam: z.boolean().optional(),
  canUseBulkActions: z.boolean().optional(),
}).partial().nullable().optional()

const inviteSchema = z.object({
  email: z.string().email("Valid email is required"),
  role: z.enum(["owner", "admin", "viewer"]).default("admin"),
  scope: scopeSchema,
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can invite teammates", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = inviteSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { email, role, scope } = parsed.data
  // If scope is provided, normalize to a full UserScope shape.
  let scopeValue: UserScope | null = null
  if (scope) {
    scopeValue = {
      allowedChannelIds: scope.allowedChannelIds ?? null,
      allowedLabelIds: scope.allowedLabelIds ?? null,
      maskPhoneNumbers: !!scope.maskPhoneNumbers,
      canSendReplies: scope.canSendReplies !== false,
      canManageTeam: !!scope.canManageTeam,
      canUseBulkActions: scope.canUseBulkActions !== false,
    }
  }
  try {
    const result = await inviteTeammate(ctx.tenant.id, ctx.user.id, {
      email,
      role,
      scope: scopeValue,
    })
    // Build the shareable URL for the owner. The frontend can render this as
    // a clickable link or a copy-to-clipboard chip.
    const origin = process.env.APP_ORIGIN || "http://localhost:3000"
    const inviteUrl = `${origin}/invite?token=${result.invite.token}`
    return json({ ...result, inviteUrl })
  } catch (e: any) {
    if (e.message?.includes("already exists")) return errorResponse(e.message, 409)
    return errorResponse(e.message || "Failed to invite teammate", 400)
  }
}

// Re-export for test convenience
export { getTeammateScope }
