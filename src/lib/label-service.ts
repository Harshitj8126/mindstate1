// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — LABEL SERVICE (conversation + contact labels)
//
// Per-tenant labels (tags) for conversations AND contacts. Two parallel
// hierarchies:
//   - ConversationLabel + ConversationLabelLink  (tags on conversations)
//   - ContactLabel + ContactLabelLink           (tags on contacts)
//
// Both hierarchies are tenant-scoped: name is unique per tenant. Colors
// default to the brand green (#145A32). Links are idempotent — re-adding
// an existing label is a no-op via upsert.
//
// Phase 2 also exposes `getOrCreateContact` here because the unified inbox
// uses labels + contacts together — when an inbound message arrives from a
// customer we don't yet know, we de-hash them into a Contact and tag with
// any labels the inbox user chooses.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { sha256 } from "./auth"

const DEFAULT_COLOR = "#145A32"

function isValidColor(c: unknown): c is string {
  return typeof c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(c)
}

// ─── Conversation labels ──────────────────────────────────────────────────

export async function createLabel(
  tenantId: string,
  name: string,
  color?: string
): Promise<{ id: string; name: string; color: string; createdAt: string }> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error("Label name is required")
  const existing = await db.conversationLabel.findFirst({
    where: { tenantId, name: trimmed },
  })
  if (existing) throw new Error("A label with this name already exists")

  const label = await db.conversationLabel.create({
    data: {
      tenantId,
      name: trimmed,
      color: isValidColor(color) ? (color as string) : DEFAULT_COLOR,
    },
  })
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    createdAt: label.createdAt.toISOString(),
  }
}

export async function listLabels(tenantId: string): Promise<Array<{
  id: string
  name: string
  color: string
  createdAt: string
}>> {
  const labels = await db.conversationLabel.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, createdAt: true },
  })
  return labels.map((l) => ({
    id: l.id,
    name: l.name,
    color: l.color,
    createdAt: l.createdAt.toISOString(),
  }))
}

export async function deleteLabel(tenantId: string, labelId: string): Promise<{ ok: true }> {
  // Verify ownership — the link table cascades on delete, but we want to
  // make sure no cross-tenant delete is possible.
  const existing = await db.conversationLabel.findFirst({
    where: { id: labelId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Label not found")
  await db.conversationLabel.delete({ where: { id: labelId } })
  return { ok: true }
}

export async function applyLabel(
  tenantId: string,
  conversationId: string,
  labelId: string,
  assignedBy?: string
): Promise<{ ok: true }> {
  // Verify the conversation belongs to the tenant.
  const conv = await db.conversation.findFirst({
    where: { id: conversationId, tenantId },
    select: { id: true },
  })
  if (!conv) throw new Error("Conversation not found")

  // Verify the label belongs to the tenant.
  const label = await db.conversationLabel.findFirst({
    where: { id: labelId, tenantId },
    select: { id: true },
  })
  if (!label) throw new Error("Label not found")

  // Idempotent upsert — no error if the link already exists.
  await db.conversationLabelLink.upsert({
    where: { conversationId_labelId: { conversationId, labelId } },
    update: {},
    create: { conversationId, labelId, assignedBy: assignedBy || null },
  })
  return { ok: true }
}

export async function removeLabel(
  tenantId: string,
  conversationId: string,
  labelId: string
): Promise<{ ok: true }> {
  // Idempotent delete — no error if the link doesn't exist. Tenant isolation
  // is enforced via the conversationId lookup.
  await db.conversationLabelLink.deleteMany({
    where: {
      conversationId,
      labelId,
      conversation: { tenantId },
    },
  })
  return { ok: true }
}

// ─── Contact labels ────────────────────────────────────────────────────────

export async function createContactLabel(
  tenantId: string,
  name: string,
  color?: string
): Promise<{ id: string; name: string; color: string; createdAt: string }> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error("Label name is required")
  const existing = await db.contactLabel.findFirst({
    where: { tenantId, name: trimmed },
  })
  if (existing) throw new Error("A contact label with this name already exists")

  const label = await db.contactLabel.create({
    data: {
      tenantId,
      name: trimmed,
      color: isValidColor(color) ? (color as string) : DEFAULT_COLOR,
    },
  })
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    createdAt: label.createdAt.toISOString(),
  }
}

export async function listContactLabels(tenantId: string): Promise<Array<{
  id: string
  name: string
  color: string
  createdAt: string
}>> {
  const labels = await db.contactLabel.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, createdAt: true },
  })
  return labels.map((l) => ({
    id: l.id,
    name: l.name,
    color: l.color,
    createdAt: l.createdAt.toISOString(),
  }))
}

export async function deleteContactLabel(tenantId: string, labelId: string): Promise<{ ok: true }> {
  const existing = await db.contactLabel.findFirst({
    where: { id: labelId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Contact label not found")
  await db.contactLabel.delete({ where: { id: labelId } })
  return { ok: true }
}

export async function applyContactLabel(
  tenantId: string,
  contactId: string,
  labelId: string
): Promise<{ ok: true }> {
  const contact = await db.contact.findFirst({
    where: { id: contactId, tenantId },
    select: { id: true },
  })
  if (!contact) throw new Error("Contact not found")

  const label = await db.contactLabel.findFirst({
    where: { id: labelId, tenantId },
    select: { id: true },
  })
  if (!label) throw new Error("Contact label not found")

  await db.contactLabelLink.upsert({
    where: { contactId_labelId: { contactId, labelId } },
    update: {},
    create: { contactId, labelId },
  })
  return { ok: true }
}

export async function removeContactLabel(
  tenantId: string,
  contactId: string,
  labelId: string
): Promise<{ ok: true }> {
  await db.contactLabelLink.deleteMany({
    where: {
      contactId,
      labelId,
      contact: { tenantId },
    },
  })
  return { ok: true }
}

// ─── Contact de-hashing ───────────────────────────────────────────────────
// Find or create a Contact for a given customerIdentifierHash. If the
// contact already exists, update any new info we've learned (e.g. we got the
// customer's name from a later conversation). Links the contact to any
// conversations with the same hash that aren't linked yet.
//
// This is the bridge from the privacy-preserving hashed-identifier world
// (Conversation.customerIdentifierHash) to the de-hashed Contact profile
// (with name, phone, email, handle) that the inbox UI displays.
export async function getOrCreateContact(
  tenantId: string,
  customerIdentifierHash: string,
  info: {
    name?: string | null
    phone?: string | null
    email?: string | null
    handle?: string | null
    avatarUrl?: string | null
  } = {}
): Promise<{ id: string; name: string | null; phone: string | null; email: string | null; handle: string | null; isNew: boolean }> {
  // Find existing contact by hash (the unique key on Contact).
  let contact = await db.contact.findUnique({
    where: { customerIdentifierHash },
    select: {
      id: true, name: true, phone: true, email: true, handle: true, avatarUrl: true,
    },
  })

  if (!contact) {
    // Create a new contact — de-hash the customer into a profile.
    contact = await db.contact.create({
      data: {
        tenantId,
        customerIdentifierHash,
        name: info.name || null,
        phone: info.phone || null,
        email: info.email || null,
        handle: info.handle || null,
        avatarUrl: info.avatarUrl || null,
        lastSeenAt: new Date(),
      },
    })
  } else {
    // Update the contact with any newly-learned info (only fill in fields
    // that were previously null — never overwrite a known value).
    const updateData: any = { lastSeenAt: new Date() }
    if (info.name && !contact.name) updateData.name = info.name
    if (info.phone && !contact.phone) updateData.phone = info.phone
    if (info.email && !contact.email) updateData.email = info.email
    if (info.handle && !contact.handle) updateData.handle = info.handle
    if (info.avatarUrl && !contact.avatarUrl) updateData.avatarUrl = info.avatarUrl
    if (Object.keys(updateData).length > 1) {
      contact = await db.contact.update({
        where: { id: contact.id },
        data: updateData,
        select: {
          id: true, name: true, phone: true, email: true, handle: true, avatarUrl: true,
        },
      })
    }
  }

  // Link any conversations with this hash that aren't linked yet.
  // This is a fast bulk update — sets contactId on the matching conversations.
  await db.conversation.updateMany({
    where: {
      tenantId,
      customerIdentifierHash,
      contactId: null,
    },
    data: { contactId: contact.id },
  })

  return {
    id: contact.id,
    name: contact.name,
    phone: contact.phone,
    email: contact.email,
    handle: contact.handle,
    isNew: false, // the caller can derive "is new" from `info.phone !== contact.phone` etc.
  }
}

// ─── Hash a customer identifier (helper for tests + the receive path) ──
export function hashCustomerIdentifier(identifier: string): string {
  return sha256(identifier)
}
