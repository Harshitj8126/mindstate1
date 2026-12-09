import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, type UserScope } from "@/lib/api-helpers"
import { updateTeammate, removeTeammate } from "@/lib/team-service"

// PATCH /api/v1/team/[id]
// Body: { name?, role?, scope?, isActive? }
//
// Updates a teammate's profile / role / scope / active status. Owner-only.
// Soft-delete (isActive=false) preserves the User row so message attribution
// + private note authorship is preserved.
const updateSchema = z.object({
  name: z.string().optional(),
  role: z.enum(["owner", "admin", "viewer"]).optional(),
  scope: z.object({
    allowedChannelIds: z.array(z.string()).nullable().optional(),
    allowedLabelIds: z.array(z.string()).nullable().optional(),
    maskPhoneNumbers: z.boolean().optional(),
    canSendReplies: z.boolean().optional(),
    canManageTeam: z.boolean().optional(),
    canUseBulkActions: z.boolean().optional(),
  }).nullable().optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can update teammates", 403)
  }
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { name, role, scope, isActive } = parsed.data

  // Normalize scope to a full UserScope if provided.
  let scopeValue: UserScope | null | undefined = undefined
  if (scope !== undefined) {
    scopeValue = scope === null ? null : {
      allowedChannelIds: scope.allowedChannelIds ?? null,
      allowedLabelIds: scope.allowedLabelIds ?? null,
      maskPhoneNumbers: !!scope.maskPhoneNumbers,
      canSendReplies: scope.canSendReplies !== false,
      canManageTeam: !!scope.canManageTeam,
      canUseBulkActions: scope.canUseBulkActions !== false,
    }
  }

  try {
    const updated = await updateTeammate(ctx.tenant.id, id, {
      name,
      role,
      scope: scopeValue,
      isActive,
    })
    return json({ teammate: updated })
  } catch (e: any) {
    if (e.message?.includes("not found")) return errorResponse(e.message, 404)
    return errorResponse(e.message || "Failed to update teammate", 400)
  }
}

// DELETE /api/v1/team/[id]
//
// Soft-deletes a teammate — sets isActive=false. The User row stays so
// message attribution + private note authorship is preserved. Unassigns
// any conversations currently assigned to this teammate.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can remove teammates", 403)
  }
  const { id } = await params
  // Prevent self-removal — the owner can't soft-delete their own account.
  if (id === ctx.user.id) {
    return errorResponse("You cannot remove your own account", 400)
  }
  try {
    await removeTeammate(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (e: any) {
    if (e.message?.includes("not found")) return errorResponse(e.message, 404)
    return errorResponse(e.message || "Failed to remove teammate", 400)
  }
}
