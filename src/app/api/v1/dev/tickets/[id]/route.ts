import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { getTicket, updateTicket, type TicketStatus, type TicketPriority } from "@/lib/ticket-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/tickets/[id] — ticket detail.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "tickets:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const ticket = await getTicket(ctx.tenant.id, id)
  if (!ticket) return errorResponse("Ticket not found", 404)
  return json({ ticket })
}

// PATCH /api/v1/dev/tickets/[id] — update a ticket.
const patchSchema = z.object({
  title: z.string().max(200).optional(),
  description: z.string().max(8000).nullable().optional(),
  status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  assignedTo: z.union([z.string(), z.null()]).optional(),
  customFields: z.record(z.string(), z.any()).nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "tickets:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const ticket = await updateTicket(
      ctx.tenant.id,
      id,
      {
        title: parsed.data.title,
        description: parsed.data.description,
        status: parsed.data.status as TicketStatus | undefined,
        priority: parsed.data.priority as TicketPriority | undefined,
        assignedTo: parsed.data.assignedTo,
        customFields: parsed.data.customFields,
        tags: parsed.data.tags,
      },
      { userId: ctx.user.id, userName: ctx.user.name || ctx.user.email || "API" },
    )
    return json({ ticket })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update ticket", 400)
  }
}
