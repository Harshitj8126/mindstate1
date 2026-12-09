import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import {
  listTickets,
  createTicket,
  type TicketPriority,
  type TicketSourceType,
} from "@/lib/ticket-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/tickets — list tickets.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "tickets:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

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

// POST /api/v1/dev/tickets — create a ticket.
const postSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(8000).optional(),
  conversationId: z.string().optional(),
  messageId: z.string().optional(),
  channel: z.string().optional(),
  connectedChannelId: z.string().optional(),
  contactId: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  sourceType: z.enum(["manual", "reaction", "automation", "ai_agent"]).optional(),
  customFields: z.record(z.string(), z.any()).optional(),
  tags: z.array(z.string()).optional(),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "tickets:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const ticket = await createTicket(ctx.tenant.id, {
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      conversationId: parsed.data.conversationId ?? null,
      messageId: parsed.data.messageId ?? null,
      channel: parsed.data.channel ?? null,
      connectedChannelId: parsed.data.connectedChannelId ?? null,
      contactId: parsed.data.contactId ?? null,
      priority: (parsed.data.priority as TicketPriority) || null,
      sourceType: (parsed.data.sourceType as TicketSourceType) || "manual",
      createdBy: ctx.user.id,
      createdByName: ctx.user.name || ctx.user.email || "API",
      customFields: parsed.data.customFields ?? null,
      tags: parsed.data.tags ?? null,
    })
    return json({ ticket }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create ticket", 400)
  }
}
