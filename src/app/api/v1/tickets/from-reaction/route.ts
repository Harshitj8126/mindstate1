import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createTicketFromReaction } from "@/lib/ticket-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/tickets/from-reaction — requirement 2 — emoji reaction
// shortcut. Creates a ticket with sourceType="reaction", title="Ticket
// from reaction: <emoji>", description=the message content. Same carry-over
// as from-message.
//
// Body: { messageId, emoji, userId }
const schema = z.object({
  messageId: z.string().min(1),
  emoji: z.string().min(1).max(20),
  userId: z.string().min(1).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const userId = parsed.data.userId || ctx.user.id
    const userName = ctx.user.name || ctx.user.email || "Teammate"
    const ticket = await createTicketFromReaction(
      ctx.tenant.id,
      parsed.data.messageId,
      parsed.data.emoji,
      userId,
      userName
    )
    return json({ ticket }, 201)
  } catch (e: any) {
    const msg = e?.message || "Failed to create ticket from reaction"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
