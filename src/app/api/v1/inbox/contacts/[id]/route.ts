import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { maybeMaskPhone, applyUserScope, isOwner } from "@/lib/inbox-service"

// GET /api/v1/inbox/contacts/[id] — contact detail: profile, labels, custom
//   fields, notes, + the list of conversations linked to this contact.
// PATCH /api/v1/inbox/contacts/[id] — update contact fields (name, phone,
//   email, handle, notes, customFields).
//
// For scoped teammates, conversations returned are filtered through
// applyUserScope so a hidden conversation is never leaked via the contact
// detail view.

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const contact = await db.contact.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      labels: { include: { label: { select: { id: true, name: true, color: true } } } },
    },
  })
  if (!contact) return errorResponse("Contact not found", 404)

  const convs = await db.conversation.findMany({
    where: applyUserScope(ctx, { contactId: id }),
    orderBy: { lastMessageAt: "desc" },
    select: {
      id: true, channel: true, sessionId: true,
      lastMessageAt: true, messageCount: true,
      escalated: true, resolved: true, isArchived: true,
      connectedChannel: { select: { id: true, type: true, label: true, phoneNumber: true, accountUsername: true } },
    },
    take: 50,
  })

  return json({
    contact: {
      id: contact.id,
      name: contact.name,
      phone: maybeMaskPhone(ctx, contact.phone),
      email: contact.email,
      handle: contact.handle,
      avatarUrl: contact.avatarUrl,
      notes: contact.notes,
      customFields: contact.customFields ? JSON.parse(contact.customFields) : null,
      labels: contact.labels.map((l) => ({ id: l.label.id, name: l.label.name, color: l.label.color })),
      createdAt: contact.createdAt.toISOString(),
      conversations: convs.map((c) => ({
        id: c.id,
        channel: c.channel,
        sessionId: c.sessionId,
        lastMessageAt: c.lastMessageAt.toISOString(),
        messageCount: c.messageCount,
        escalated: c.escalated,
        resolved: c.resolved,
        isArchived: c.isArchived,
        connectedChannel: c.connectedChannel
          ? {
              id: c.connectedChannel.id,
              type: c.connectedChannel.type,
              label: c.connectedChannel.label,
              phoneNumber: maybeMaskPhone(ctx, c.connectedChannel.phoneNumber),
              accountUsername: c.connectedChannel.accountUsername,
            }
          : null,
      })),
    },
  })
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))

  const existing = await db.contact.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Contact not found", 404)

  const data: any = {}
  if (typeof body.name === "string") data.name = body.name.trim() || null
  if (typeof body.phone === "string") data.phone = body.phone.trim() || null
  if (typeof body.email === "string") data.email = body.email.trim() || null
  if (typeof body.handle === "string") data.handle = body.handle.trim() || null
  if (typeof body.notes === "string") data.notes = body.notes || null
  if (body.customFields && typeof body.customFields === "object") {
    data.customFields = JSON.stringify(body.customFields)
  }
  const updated = await db.contact.update({ where: { id }, data })
  return json({
    contact: {
      ...updated,
      // Mask phone per the calling user's scope before returning.
      phone: maybeMaskPhone(ctx, updated.phone),
      customFields: updated.customFields ? JSON.parse(updated.customFields) : null,
    },
  })
}
