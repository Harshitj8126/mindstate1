import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTicket, updateTicket, type TicketStatus, type TicketPriority } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets/[id] — full ticket detail.
//
// Returns: serialized ticket + events + contact + conversation + source
// message. 404 if the ticket doesn't exist or belongs to a different tenant.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const ticket = await getTicket(ctx.tenant.id, id)
  if (!ticket) return errorResponse("Ticket not found", 404)
  return json({ ticket })
}

// PATCH /api/v1/tickets/[id] — update a ticket.
//
// Body (any subset): { title, description, status, priority, assignedTo,
//                      customFields, tags }
//
// Logs TicketEvent rows for status / priority / assignment changes. Sets
// firstResponseAt the first time the ticket transitions away from open.
// Sets resolvedAt when status="resolved". Sets closedAt when
// status="closed". Updates lastUpdatedAt.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  if (!body || typeof body !== "object") return errorResponse("Invalid JSON body", 400)

  try {
    const ticket = await updateTicket(
      ctx.tenant.id,
      id,
      {
        title: body.title,
        description: body.description,
        status: body.status as TicketStatus | undefined,
        priority: body.priority as TicketPriority | undefined,
        assignedTo: body.assignedTo === undefined ? undefined : (body.assignedTo === null ? null : String(body.assignedTo)),
        customFields: body.customFields,
        tags: Array.isArray(body.tags) ? body.tags : (body.tags === null ? null : undefined),
      },
      { userId: ctx.user.id, userName: ctx.user.name || ctx.user.email }
    )
    return json({ ticket })
  } catch (e: any) {
    const msg = e?.message || "Failed to update ticket"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
