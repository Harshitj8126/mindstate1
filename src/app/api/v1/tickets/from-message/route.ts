import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createTicketFromMessage, type TicketPriority, type TicketSourceType } from "@/lib/ticket-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/tickets/from-message — requirement 1 — one-click ticket from
// a message. Fetches the message + conversation + uses the message content
// as the description (or a provided title). Carries channel + contact +
// connectedChannel automatically.
//
// Body: { messageId, title?, priority?, sourceType? }
const schema = z.object({
  messageId: z.string().min(1),
  title: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  sourceType: z.enum(["manual", "reaction", "automation", "ai_agent"]).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const ticket = await createTicketFromMessage(ctx.tenant.id, parsed.data.messageId, {
      title: parsed.data.title,
      priority: parsed.data.priority as TicketPriority | undefined,
      sourceType: parsed.data.sourceType as TicketSourceType | undefined,
      createdBy: ctx.user.id,
      createdByName: ctx.user.name || ctx.user.email || "Teammate",
    })
    return json({ ticket }, 201)
  } catch (e: any) {
    const msg = e?.message || "Failed to create ticket from message"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
