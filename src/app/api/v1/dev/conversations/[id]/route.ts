import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import {
  getConversationDetail,
  assignConversation,
  addLabelToConversation,
  removeLabelFromConversation,
} from "@/lib/inbox-service"
import { z } from "zod"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/conversations/[id] — conversation detail.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "conversations:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const detail = await getConversationDetail(ctx, id)
  if (!detail) return errorResponse("Conversation not found", 404)
  return json({ conversation: detail })
}

// PATCH /api/v1/dev/conversations/[id] — update labels / assignment.
// Body: { assignedTo?: string|null, addLabels?: string[], removeLabels?: string[] }
const patchSchema = z.object({
  assignedTo: z.union([z.string(), z.null()]).optional(),
  addLabels: z.array(z.string()).optional(),
  removeLabels: z.array(z.string()).optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "conversations:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  // Confirm conversation exists in this tenant.
  const conversation = await db.conversation.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!conversation) return errorResponse("Conversation not found", 404)

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { assignedTo, addLabels, removeLabels } = parsed.data

  const updates: string[] = []
  if (assignedTo !== undefined) {
    // Validate assignee belongs to the tenant (or null = unassign).
    if (assignedTo) {
      const user = await db.user.findFirst({
        where: { id: assignedTo, tenantId: ctx.tenant.id },
        select: { id: true },
      })
      if (!user) return errorResponse("Assignee not found in this tenant", 422)
    }
    await assignConversation(ctx, id, assignedTo)
    updates.push("assignedTo")
  }
  if (addLabels && addLabels.length > 0) {
    for (const labelId of addLabels) {
      try {
        await addLabelToConversation(ctx, id, labelId)
        updates.push(`addLabel:${labelId}`)
      } catch {
        // skip invalid label
      }
    }
  }
  if (removeLabels && removeLabels.length > 0) {
    for (const labelId of removeLabels) {
      try {
        await removeLabelFromConversation(ctx, id, labelId)
        updates.push(`removeLabel:${labelId}`)
      } catch {
        // skip invalid label
      }
    }
  }

  return json({ updated: updates })
}
