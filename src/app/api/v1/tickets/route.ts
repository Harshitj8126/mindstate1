import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listTickets, createTicket, type TicketPriority, type TicketSourceType } from "@/lib/ticket-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tickets — list tickets with filters.
//
// Query params (all optional):
//   - status: open | in_progress | resolved | closed
//   - assignedTo: userId
//   - channel: whatsapp | instagram | website | widget
//   - sourceType: manual | reaction | automation | ai_agent
//   - priority: low | medium | high | urgent
//   - contactId, conversationId
//   - search: substring on title/description/ticketNumber
//   - stale: "true" — tickets with lastUpdatedAt < now - 72h
//   - unassigned: "true" — assignedTo IS NULL AND status IN (open, in_progress)
//   - page, pageSize (default 1, 50; max 200)
//   - sortBy: lastUpdatedAt | createdAt | priority (default lastUpdatedAt)
//   - sortDir: asc | desc (default desc)
//
// There is NO businessType gate — any tenant can list tickets.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const result = await listTickets(ctx.tenant.id, {
    status: (sp.get("status") as any) || undefined,
    assignedTo: sp.get("assignedTo") || undefined,
    channel: sp.get("channel") || undefined,
    sourceType: (sp.get("sourceType") as any) || undefined,
    priority: (sp.get("priority") as any) || undefined,
    contactId: sp.get("contactId") || undefined,
    conversationId: sp.get("conversationId") || undefined,
    search: sp.get("search") || undefined,
    stale: sp.get("stale") === "true" || undefined,
    unassigned: sp.get("unassigned") === "true" || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "50", 10),
    sortBy: (sp.get("sortBy") as any) || undefined,
    sortDir: (sp.get("sortDir") as any) || undefined,
  })
  return json(result)
}

// POST /api/v1/tickets — create a ticket manually.
//
// Body: { title, description?, conversationId?, messageId?, channel?,
//         connectedChannelId?, contactId?, priority?, sourceType?,
//         customFields?, tags? }
//
// `createdBy` + `createdByName` are filled from the auth context.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  if (!body || typeof body !== "object") return errorResponse("Invalid JSON body", 400)
  if (typeof body.title !== "string" || !body.title.trim()) {
    return errorResponse("title is required", 422)
  }

  try {
    const ticket = await createTicket(ctx.tenant.id, {
      title: body.title,
      description: body.description ?? null,
      conversationId: body.conversationId ?? null,
      messageId: body.messageId ?? null,
      channel: body.channel ?? null,
      connectedChannelId: body.connectedChannelId ?? null,
      contactId: body.contactId ?? null,
      priority: (body.priority as TicketPriority) || null,
      sourceType: (body.sourceType as TicketSourceType) || null,
      createdBy: ctx.user.id,
      createdByName: ctx.user.name || ctx.user.email || "Teammate",
      customFields: body.customFields ?? null,
      tags: Array.isArray(body.tags) ? body.tags : null,
    })
    return json({ ticket }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create ticket", 400)
  }
}
