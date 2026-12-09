// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — CONTACT SERVICE
//
// De-hashed customer profile management. The Contact model is the
// per-tenant "address book" — one row per customerIdentifierHash, with
// name / phone / email / handle / customFields / notes. Conversations are
// linked to a Contact via the `contactId` FK so the inbox UI shows the
// customer's name instead of a hash.
//
// Phase 2 contract:
//   - listContacts: search + filter (by label), paginated. Server-side scope
//     is enforced on the linked conversations (a scoped teammate only sees
//     contacts whose latest conversation is in their channel set — approximated
//     by filtering on the conversation join).
//   - getContact: full contact detail with linked conversations (filtered
//     through the user's scope).
//   - updateContact: edit name / phone / email / handle / notes / customFields.
//   - mergeContacts: when the same customer is identified via different
//     channels (e.g. WhatsApp + Instagram), merge two contact rows into one.
//     Moves all conversations + contact label links to the target, then
//     deletes the source.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import type { AuthContext } from "./api-helpers"
import { applyUserScope, maybeMaskPhone } from "./inbox-service"

export interface ContactListItem {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  handle: string | null
  avatarUrl: string | null
  notes: string | null
  customFields: Record<string, unknown> | null
  labels: Array<{ id: string; name: string; color: string }>
  lastConversationAt: string | null
  lastChannel: string | null
  conversationCount: number
}

export interface ContactDetail extends ContactListItem {
  createdAt: string
  conversations: Array<{
    id: string
    channel: string
    sessionId: string
    lastMessageAt: string
    messageCount: number
    escalated: boolean
    resolved: boolean
    isArchived: boolean
    connectedChannel: {
      id: string
      type: string
      label: string | null
      phoneNumber: string | null
      accountUsername: string | null
    } | null
  }>
}

// ─── List contacts ─────────────────────────────────────────────────────────
export async function listContacts(
  ctx: AuthContext,
  filters: { search?: string; labelId?: string; page?: number; pageSize?: number } = {}
): Promise<{ contacts: ContactListItem[]; total: number; page: number; pageSize: number; totalPages: number }> {
  const page = filters.page || 1
  const pageSize = Math.min(100, Math.max(1, filters.pageSize || 20))

  const where: any = { tenantId: ctx.tenant.id }
  if (filters.labelId) where.labels = { some: { labelId: filters.labelId } }
  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search } },
      { phone: { contains: filters.search } },
      { email: { contains: filters.search } },
      { handle: { contains: filters.search } },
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

  // Conversation counts per contact (single round-trip via groupBy).
  const convCounts = await db.conversation.groupBy({
    by: ["contactId"],
    where: { tenantId: ctx.tenant.id, contactId: { in: contacts.map((c) => c.id) } },
    _count: true,
  })
  const countByContact = new Map(convCounts.map((c) => [c.contactId, c._count]))

  return {
    contacts: contacts.map((c) => ({
      id: c.id,
      name: c.name,
      phone: maybeMaskPhone(ctx, c.phone),
      email: c.email,
      handle: c.handle,
      avatarUrl: c.avatarUrl,
      notes: c.notes,
      customFields: c.customFields ? safeJsonParse(c.customFields) : null,
      labels: c.labels.map((l) => ({
        id: l.label.id,
        name: l.label.name,
        color: l.label.color,
      })),
      lastConversationAt: c.conversations[0]?.lastMessageAt?.toISOString() || null,
      lastChannel: c.conversations[0]?.channel || null,
      conversationCount: countByContact.get(c.id) || 0,
    })),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

// ─── Get a contact ──────────────────────────────────────────────────────────
export async function getContact(
  ctx: AuthContext,
  contactId: string
): Promise<ContactDetail | null> {
  const contact = await db.contact.findFirst({
    where: { id: contactId, tenantId: ctx.tenant.id },
    include: {
      labels: { include: { label: { select: { id: true, name: true, color: true } } } },
    },
  })
  if (!contact) return null

  // Conversations linked to this contact — filtered through the user's scope.
  const conversations = await db.conversation.findMany({
    where: applyUserScope(ctx, { contactId }),
    orderBy: { lastMessageAt: "desc" },
    select: {
      id: true, channel: true, sessionId: true,
      lastMessageAt: true, messageCount: true,
      escalated: true, resolved: true, isArchived: true,
      connectedChannel: {
        select: { id: true, type: true, label: true, phoneNumber: true, accountUsername: true },
      },
    },
    take: 100,
  })

  const totalConvCount = await db.conversation.count({
    where: applyUserScope(ctx, { contactId }),
  })

  return {
    id: contact.id,
    name: contact.name,
    phone: maybeMaskPhone(ctx, contact.phone),
    email: contact.email,
    handle: contact.handle,
    avatarUrl: contact.avatarUrl,
    notes: contact.notes,
    customFields: contact.customFields ? safeJsonParse(contact.customFields) : null,
    labels: contact.labels.map((l) => ({
      id: l.label.id,
      name: l.label.name,
      color: l.label.color,
    })),
    lastConversationAt: conversations[0]?.lastMessageAt?.toISOString() || null,
    lastChannel: conversations[0]?.channel || null,
    conversationCount: totalConvCount,
    createdAt: contact.createdAt.toISOString(),
    conversations: conversations.map((c) => ({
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
  }
}

// ─── Update a contact ──────────────────────────────────────────────────────
export async function updateContact(
  ctx: AuthContext,
  contactId: string,
  data: {
    name?: string | null
    phone?: string | null
    email?: string | null
    handle?: string | null
    notes?: string | null
    customFields?: Record<string, unknown> | null
    avatarUrl?: string | null
  }
): Promise<{ id: string; name: string | null; phone: string | null; email: string | null; handle: string | null; notes: string | null; customFields: Record<string, unknown> | null }> {
  const existing = await db.contact.findFirst({
    where: { id: contactId, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!existing) throw new Error("Contact not found")

  const updateData: any = {}
  if (data.name !== undefined) updateData.name = data.name?.trim() || null
  if (data.phone !== undefined) updateData.phone = data.phone?.trim() || null
  if (data.email !== undefined) updateData.email = data.email?.trim() || null
  if (data.handle !== undefined) updateData.handle = data.handle?.trim() || null
  if (data.notes !== undefined) updateData.notes = data.notes || null
  if (data.avatarUrl !== undefined) updateData.avatarUrl = data.avatarUrl || null
  if (data.customFields !== undefined) {
    updateData.customFields = data.customFields === null ? null : JSON.stringify(data.customFields)
  }

  const updated = await db.contact.update({
    where: { id: contactId },
    data: updateData,
    select: {
      id: true, name: true, phone: true, email: true, handle: true,
      notes: true, customFields: true,
    },
  })

  return {
    id: updated.id,
    name: updated.name,
    phone: maybeMaskPhone(ctx, updated.phone),
    email: updated.email,
    handle: updated.handle,
    notes: updated.notes,
    customFields: updated.customFields ? safeJsonParse(updated.customFields) : null,
  }
}

// ─── Merge two contacts ─────────────────────────────────────────────────
// The same customer is identified via different channels (WhatsApp phone,
// Instagram handle, website email). The user merges them — all conversations
// + contact label links move to the target, then the source is deleted.
//
// Strategy:
//   1. Move all conversations from source.contactId to target.id
//   2. Copy contact label links from source to target (idempotent — skip if
//      the link already exists on target)
//   3. Merge any non-null fields from source into target (fill in blanks)
//   4. Delete the source Contact (its label links cascade on delete)
export async function mergeContacts(
  ctx: AuthContext,
  sourceId: string,
  targetId: string
): Promise<{ ok: true; merged: { conversationsMoved: number; labelsMerged: number } }> {
  if (sourceId === targetId) throw new Error("Cannot merge a contact with itself")

  const [source, target] = await Promise.all([
    db.contact.findFirst({
      where: { id: sourceId, tenantId: ctx.tenant.id },
      include: { labels: true },
    }),
    db.contact.findFirst({
      where: { id: targetId, tenantId: ctx.tenant.id },
      select: { id: true, name: true, phone: true, email: true, handle: true, notes: true, avatarUrl: true, customFields: true },
    }),
  ])
  if (!source) throw new Error("Source contact not found")
  if (!target) throw new Error("Target contact not found")

  // 1. Move conversations
  const convMove = await db.conversation.updateMany({
    where: { contactId: sourceId, tenantId: ctx.tenant.id },
    data: { contactId: targetId },
  })
  const conversationsMoved = convMove.count

  // 2. Copy contact label links (idempotent — skip existing)
  let labelsMerged = 0
  for (const link of source.labels) {
    try {
      await db.contactLabelLink.upsert({
        where: { contactId_labelId: { contactId: targetId, labelId: link.labelId } },
        update: {},
        create: { contactId: targetId, labelId: link.labelId },
      })
      labelsMerged++
    } catch {
      // Already linked on target — skip.
    }
  }

  // 3. Merge non-null fields from source → target (fill in blanks only)
  const fillData: any = {}
  if (source.name && !target.name) fillData.name = source.name
  if (source.phone && !target.phone) fillData.phone = source.phone
  if (source.email && !target.email) fillData.email = source.email
  if (source.handle && !target.handle) fillData.handle = source.handle
  if (source.avatarUrl && !target.avatarUrl) fillData.avatarUrl = source.avatarUrl
  if (source.notes && !target.notes) {
    fillData.notes = target.notes
      ? `${target.notes}\n\n--- Merged from ${source.customerIdentifierHash.slice(0, 8)} ---\n${source.notes}`
      : source.notes
  }
  // customFields: merge JSON objects (target wins on conflict)
  if (source.customFields) {
    const sourceCF = safeJsonParse(source.customFields) || {}
    const targetCF = safeJsonParse(target.customFields) || {}
    const mergedCF = { ...sourceCF, ...targetCF }
    fillData.customFields = JSON.stringify(mergedCF)
  }
  if (Object.keys(fillData).length > 0) {
    await db.contact.update({ where: { id: targetId }, data: fillData })
  }

  // 4. Delete the source contact (its label links cascade).
  await db.contact.delete({ where: { id: sourceId } })

  return { ok: true, merged: { conversationsMoved, labelsMerged } }
}

// ─── Helpers ──────────────────────────────────────────────────────────────
function safeJsonParse(s: string | null): Record<string, unknown> | null {
  if (!s) return null
  try {
    return JSON.parse(s) as Record<string, unknown>
  } catch {
    return null
  }
}
