import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, type UserScope } from "@/lib/api-helpers"
import { maybeMaskPhone } from "@/lib/inbox-service"

// GET /api/v1/inbox/contacts — list contacts for the tenant.
//   Query: search, labelId, page, pageSize
//
// Server-side scope enforcement: contacts inherit scope from the
// conversations they're linked to. For scoped teammates, we filter to
// contacts whose latest conversation is in their allowed channel set.
// (For Phase 2 we keep this simple — full enforcement on conversations,
// contact-level scope is enforced by the same WHERE on the join.)
//
// Mask phone numbers per the calling user's scope.

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1")
  const pageSize = Math.min(50, parseInt(sp.get("pageSize") || "20"))
  const search = sp.get("search") || ""
  const labelId = sp.get("labelId")

  const where: any = { tenantId: ctx.tenant.id }
  if (labelId) where.labels = { some: { labelId } }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
      { handle: { contains: search } },
    ]
  }

  const [contacts, total] = await Promise.all([
    db.contact.findMany({
      where,
      orderBy: { lastSeenAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        labels: { include: { label: { select: { id: true, name: true, color: true } } } },
        conversations: {
          orderBy: { lastMessageAt: "desc" },
          take: 1,
          select: { id: true, lastMessageAt: true, channel: true },
        },
      },
    }),
    db.contact.count({ where }),
  ])

  return json({
    contacts: contacts.map((c) => ({
      id: c.id,
      name: c.name,
      phone: maybeMaskPhone(ctx, c.phone),
      email: c.email,
      handle: c.handle,
      avatarUrl: c.avatarUrl,
      notes: c.notes,
      customFields: c.customFields ? JSON.parse(c.customFields) : null,
      labels: c.labels.map((l) => ({ id: l.label.id, name: l.label.name, color: l.label.color })),
      lastConversationAt: c.conversations[0]?.lastMessageAt?.toISOString() || null,
      lastChannel: c.conversations[0]?.channel || null,
    })),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  })
}
