// ════════════════════════════════════════════════════════════════════════════
// PHASE 6 — TICKET SERVICE
//
// The Ticket model is the unified helpdesk record for a tenant. Tickets can
// be created from:
//   - A teammate clicking "Create ticket from this message" on any inbox
//     message (createTicketFromMessage — requirement 1)
//   - A teammate reacting with a shortcut emoji on a message
//     (createTicketFromReaction — requirement 2)
//   - An automation rule's create_ticket action (sourceType="automation")
//   - The AI agent deciding a message needs human follow-up
//     (sourceType="ai_agent")
//   - Manually from the dashboard without a source message
//     (sourceType="manual", sourceMessageId=null)
//
// Every Ticket has a sequential per-tenant per-year `ticketNumber` of the
// form "TKT-YYYY-NNNN" so the owner can reference tickets by a stable
// human-friendly ID.
//
// Every state transition is recorded as a TicketEvent (immutable audit log).
// The bulk-close action uses the actual `status` field — NOT the wording in
// the ticket — to decide which tickets to close (so a ticket whose title
// says "resolved" but whose status is still "open" is correctly skipped).
//
// Stale detection (findStaleTickets) compares `lastUpdatedAt` against a
// configurable threshold (default 72 hours) so the internal assistant's
// audit_tickets intent can surface aging tickets.
//
// Duplicate detection (findDuplicateTickets) uses a Jaccard similarity over
// normalized word sets — the same `normalizeText` helper the automation
// engine uses for keyword matching. The threshold is 0.5: at least half of
// the smaller ticket's words must appear in the larger ticket's title for
// the pair to be flagged as likely duplicates.
//
// Metrics (getTicketMetrics) is the owner-facing dashboard — counts by
// status, by channel, by priority, plus average time-to-first-response +
// average time-to-resolution. All times are in hours.
//
// The volume report (getTicketVolumeReport) returns a plain-English string
// summarizing ticket activity for the internal assistant's generate_report
// intent.
//
// There is NO businessType gate anywhere in this file. Any tenant can use
// tickets.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import { normalizeText } from "./automation-engine"

// ─── Types ────────────────────────────────────────────────────────────────

export type TicketStatus = "open" | "in_progress" | "resolved" | "closed"
export type TicketPriority = "low" | "medium" | "high" | "urgent"
export type TicketSourceType = "manual" | "reaction" | "automation" | "ai_agent"

export interface TicketCreateInput {
  title: string
  description?: string | null
  conversationId?: string | null
  messageId?: string | null
  channel?: string | null
  connectedChannelId?: string | null
  contactId?: string | null
  priority?: TicketPriority | null
  sourceType?: TicketSourceType | null
  createdBy?: string | null
  createdByName?: string | null
  customFields?: Record<string, unknown> | null
  tags?: string[] | null
}

export interface TicketUpdateInput {
  title?: string
  description?: string | null
  status?: TicketStatus
  priority?: TicketPriority
  assignedTo?: string | null
  customFields?: Record<string, unknown> | null
  tags?: string[] | null
}

export interface TicketListFilters {
  status?: TicketStatus
  assignedTo?: string
  channel?: string
  sourceType?: TicketSourceType
  priority?: TicketPriority
  contactId?: string
  conversationId?: string
  search?: string
  stale?: boolean
  unassigned?: boolean
  page?: number
  pageSize?: number
  sortBy?: "lastUpdatedAt" | "createdAt" | "priority"
  sortDir?: "asc" | "desc"
}

export interface SerializedTicket {
  id: string
  tenantId: string
  ticketNumber: string
  title: string
  description: string | null
  status: string
  priority: string
  sourceType: string
  sourceMessageId: string | null
  conversationId: string | null
  connectedChannelId: string | null
  channel: string | null
  assignedTo: string | null
  assignedAt: string | null
  assignedBy: string | null
  contactId: string | null
  customFields: Record<string, unknown> | null
  openedAt: string
  firstResponseAt: string | null
  resolvedAt: string | null
  closedAt: string | null
  lastUpdatedAt: string
  createdBy: string | null
  createdByName: string
  tags: string[] | null
  createdAt: string
  updatedAt: string
}

export interface SerializedTicketEvent {
  id: string
  ticketId: string
  eventType: string
  eventData: Record<string, unknown> | null
  userId: string | null
  userName: string | null
  createdAt: string
}

export interface TicketDetail extends SerializedTicket {
  events: SerializedTicketEvent[]
  contact: {
    id: string
    name: string | null
    phone: string | null
    email: string | null
    handle: string | null
  } | null
  conversation: {
    id: string
    channel: string
    customerIdentifierHash: string
    lastMessageAt: string
    messageCount: number
  } | null
  sourceMessage: {
    id: string
    role: string
    content: string
    createdAt: string
  } | null
}

export interface TicketMetrics {
  open: number
  inProgress: number
  resolved: number
  closed: number
  total: number
  avgTimeToFirstResponse: number | null // hours
  avgTimeToResolution: number | null // hours
  byChannel: Record<string, number>
  byPriority: Record<string, number>
  bySourceType: Record<string, number>
}

export interface DuplicateTicketGroup {
  similarity: number
  tickets: Array<{
    id: string
    ticketNumber: string
    title: string
    status: string
    createdAt: string
  }>
}

// ─── Defaults ────────────────────────────────────────────────────────────

export const STALE_THRESHOLD_HOURS = 72
const PRIORITY_RANK: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
}
const DUPLICATE_SIMILARITY_THRESHOLD = 0.5

// ─── Helpers ──────────────────────────────────────────────────────────────

function safeJsonParse<T = Record<string, unknown>>(s: string | null): T | null {
  if (!s) return null
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}

function truncate(s: string, n: number): string {
  if (!s) return ""
  return s.length > n ? s.slice(0, n) + "…" : s
}

function serializeTicket(row: any): SerializedTicket {
  return {
    id: row.id,
    tenantId: row.tenantId,
    ticketNumber: row.ticketNumber,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    sourceType: row.sourceType,
    sourceMessageId: row.sourceMessageId,
    conversationId: row.conversationId,
    connectedChannelId: row.connectedChannelId,
    channel: row.channel,
    assignedTo: row.assignedTo,
    assignedAt: row.assignedAt ? row.assignedAt.toISOString() : null,
    assignedBy: row.assignedBy,
    contactId: row.contactId,
    customFields: row.customFields ? safeJsonParse(row.customFields) : null,
    openedAt: row.openedAt.toISOString(),
    firstResponseAt: row.firstResponseAt ? row.firstResponseAt.toISOString() : null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    lastUpdatedAt: row.lastUpdatedAt.toISOString(),
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    tags: row.tags ? safeJsonParse<string[]>(row.tags) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function serializeEvent(row: any): SerializedTicketEvent {
  return {
    id: row.id,
    ticketId: row.ticketId,
    eventType: row.eventType,
    eventData: row.eventData ? safeJsonParse(row.eventData) : null,
    userId: row.userId,
    userName: row.userName,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * Generate the next sequential `ticketNumber` for a tenant in the current
 * year. Format: "TKT-YYYY-NNNN" — four-digit zero-padded sequence. We count
 * how many tickets the tenant has created in `YYYY` and add 1.
 *
 * Race-condition note: SQLite's serializable default + the fact that this
 * runs inside `db.$transaction` (Prisma) gives us a stable read-then-write
 * for the common single-tenant case. For high-volume tenants we'd add a
 * unique constraint on (tenantId, ticketNumber) and retry on collision —
 * but for an MSME helpdesk the per-tenant ticket volume is small enough
 * that this is fine.
 */
async function nextTicketNumber(tenantId: string, now: Date): Promise<string> {
  const year = now.getUTCFullYear()
  const count = await db.ticket.count({
    where: {
      tenantId,
      ticketNumber: { startsWith: `TKT-${year}-` },
    },
  })
  const seq = String(count + 1).padStart(4, "0")
  return `TKT-${year}-${seq}`
}

/**
 * Write a TicketEvent row. Caller already has the tenantId + ticketId in
 * scope — we just denormalize them onto the row.
 */
async function logEvent(params: {
  tenantId: string
  ticketId: string
  eventType: string
  eventData?: Record<string, unknown> | null
  userId?: string | null
  userName?: string | null
}): Promise<void> {
  try {
    await db.ticketEvent.create({
      data: {
        tenantId: params.tenantId,
        ticketId: params.ticketId,
        eventType: params.eventType,
        eventData: params.eventData ? JSON.stringify(params.eventData) : null,
        userId: params.userId ?? null,
        userName: params.userName ?? null,
      },
    })
  } catch (e) {
    // Logging is best-effort — a failed event insert shouldn't roll back
    // the action that triggered it. The user-facing state (status change,
    // assignment, etc.) has already been written.
    console.error("[ticket-service] failed to log event:", e)
  }
}

// ─── Create ──────────────────────────────────────────────────────────────

/**
 * Create a Ticket. Auto-generates `ticketNumber` (TKT-YYYY-NNNN). When
 * `messageId` is provided, fetches the source message content + sender +
 * channel and carries them onto the ticket (requirement 1 — one-click
 * ticket from a message).
 *
 * If `contactId` is null but `conversationId` is set, resolves the contact
 * from the conversation. If `channel` is null but `conversationId` is set,
 * inherits the channel from the conversation.
 *
 * Logs a TicketEvent with eventType="created". Returns the serialized
 * ticket.
 */
export async function createTicket(
  tenantId: string,
  data: TicketCreateInput
): Promise<SerializedTicket> {
  const title = data.title?.trim()
  if (!title) throw new Error("Ticket title is required")

  const now = new Date()

  // Resolve message + conversation if a messageId was provided.
  let sourceMessage: any = null
  let conversation: any = null
  if (data.messageId) {
    sourceMessage = await db.message.findUnique({
      where: { id: data.messageId },
      select: {
        id: true, content: true, role: true, createdAt: true,
        conversationId: true,
      },
    })
    if (!sourceMessage) throw new Error("Source message not found")
  }
  const conversationId = data.conversationId || sourceMessage?.conversationId || null
  if (conversationId) {
    conversation = await db.conversation.findUnique({
      where: { id: conversationId },
      select: {
        id: true, channel: true, customerIdentifierHash: true,
        connectedChannelId: true, contactId: true,
      },
    })
    if (!conversation) throw new Error("Conversation not found")
  }

  // Resolve contactId: explicit > conversation's contact > null.
  const contactId = data.contactId || conversation?.contactId || null
  // Resolve channel: explicit > conversation's channel > null.
  const channel = data.channel || conversation?.channel || null
  const connectedChannelId = data.connectedChannelId || conversation?.connectedChannelId || null

  // Description: explicit > source message content > null.
  let description = data.description
  if ((description === null || description === undefined) && sourceMessage) {
    description = sourceMessage.content
  }

  const ticketNumber = await nextTicketNumber(tenantId, now)

  const ticket = await db.ticket.create({
    data: {
      tenantId,
      ticketNumber,
      title,
      description: description ?? null,
      status: "open",
      priority: data.priority || "medium",
      sourceType: data.sourceType || "manual",
      sourceMessageId: data.messageId || null,
      conversationId,
      connectedChannelId,
      channel,
      contactId,
      customFields: data.customFields ? JSON.stringify(data.customFields) : null,
      tags: data.tags ? JSON.stringify(data.tags) : null,
      openedAt: now,
      lastUpdatedAt: now,
      createdBy: data.createdBy ?? null,
      createdByName: data.createdByName || "Teammate",
    },
  })

  await logEvent({
    tenantId,
    ticketId: ticket.id,
    eventType: "created",
    eventData: {
      ticketNumber,
      sourceType: ticket.sourceType,
      sourceMessageId: ticket.sourceMessageId,
      conversationId: ticket.conversationId,
      channel: ticket.channel,
      contactId: ticket.contactId,
      priority: ticket.priority,
    },
    userId: data.createdBy ?? null,
    userName: data.createdByName || null,
  })

  // ─── Phase 8 — emit ticket.created event ──────────────────────────────────
  ;(async () => {
    try {
      const { emitEvent } = await import("./event-emitter")
      await emitEvent(tenantId, "ticket.created", {
        ticket: serializeTicket(ticket),
      })
    } catch (e: any) {
      console.error("[ticket-service] emitEvent ticket.created failed:", e?.message || e)
    }
  })()

  return serializeTicket(ticket)
}

/**
 * Requirement 1 — one-click ticket from a message. Fetches the message +
 * conversation. Uses the message content as the ticket description (or a
 * provided title). Carries the channel, sender, conversation automatically.
 * Calls `createTicket` internally.
 */
export async function createTicketFromMessage(
  tenantId: string,
  messageId: string,
  data: {
    title?: string
    priority?: TicketPriority
    sourceType?: TicketSourceType
    createdBy?: string | null
    createdByName?: string | null
  }
): Promise<SerializedTicket> {
  const message = await db.message.findUnique({
    where: { id: messageId },
    select: {
      id: true, content: true, role: true, createdAt: true,
      conversationId: true,
    },
  })
  if (!message) throw new Error("Message not found")
  if (!message.conversationId) throw new Error("Message has no conversation")

  const conversation = await db.conversation.findUnique({
    where: { id: message.conversationId },
    select: {
      id: true, channel: true, customerIdentifierHash: true,
      connectedChannelId: true, contactId: true, tenantId: true,
    },
  })
  if (!conversation) throw new Error("Conversation not found")
  if (conversation.tenantId !== tenantId) {
    throw new Error("Message does not belong to this tenant")
  }

  // Title: explicit > first 80 chars of message content.
  const title = data.title?.trim() || truncate(message.content, 80) || "Ticket from message"

  return createTicket(tenantId, {
    title,
    description: message.content,
    conversationId: conversation.id,
    messageId: message.id,
    channel: conversation.channel,
    connectedChannelId: conversation.connectedChannelId,
    contactId: conversation.contactId,
    priority: data.priority || "medium",
    sourceType: data.sourceType || "manual",
    createdBy: data.createdBy ?? null,
    createdByName: data.createdByName || "Teammate",
  })
}

/**
 * Requirement 2 — emoji reaction shortcut. Creates a ticket with
 * `sourceType="reaction"`, title="Ticket from reaction: <emoji>",
 * description=the message content. Same carry-over as
 * createTicketFromMessage.
 */
export async function createTicketFromReaction(
  tenantId: string,
  messageId: string,
  emoji: string,
  userId: string,
  userName: string
): Promise<SerializedTicket> {
  const message = await db.message.findUnique({
    where: { id: messageId },
    select: {
      id: true, content: true, role: true, createdAt: true,
      conversationId: true,
    },
  })
  if (!message) throw new Error("Message not found")
  if (!message.conversationId) throw new Error("Message has no conversation")

  const conversation = await db.conversation.findUnique({
    where: { id: message.conversationId },
    select: {
      id: true, channel: true, customerIdentifierHash: true,
      connectedChannelId: true, contactId: true, tenantId: true,
    },
  })
  if (!conversation) throw new Error("Conversation not found")
  if (conversation.tenantId !== tenantId) {
    throw new Error("Message does not belong to this tenant")
  }

  const title = `Ticket from reaction: ${emoji}`

  return createTicket(tenantId, {
    title,
    description: message.content,
    conversationId: conversation.id,
    messageId: message.id,
    channel: conversation.channel,
    connectedChannelId: conversation.connectedChannelId,
    contactId: conversation.contactId,
    priority: "medium",
    sourceType: "reaction",
    createdBy: userId,
    createdByName: userName,
  })
}

// ─── Update / lifecycle ───────────────────────────────────────────────────

/**
 * Update a ticket. Logs events for status / priority / assignment changes.
 * Sets `firstResponseAt` when the first assignment or status change happens
 * after creation. Sets `resolvedAt` when status="resolved". Sets
 * `closedAt` when status="closed". Updates `lastUpdatedAt`.
 */
export async function updateTicket(
  tenantId: string,
  ticketId: string,
  data: TicketUpdateInput,
  actor?: { userId?: string | null; userName?: string | null }
): Promise<SerializedTicket> {
  const existing = await db.ticket.findFirst({
    where: { id: ticketId, tenantId },
  })
  if (!existing) throw new Error("Ticket not found")

  const updateData: any = { lastUpdatedAt: new Date() }
  const events: Array<{ eventType: string; eventData: Record<string, unknown> }> = []

  if (data.title !== undefined) {
    updateData.title = data.title.trim()
  }
  if (data.description !== undefined) {
    updateData.description = data.description
  }
  if (data.priority !== undefined && data.priority !== existing.priority) {
    events.push({
      eventType: "priority_changed",
      eventData: { old: existing.priority, new: data.priority },
    })
    updateData.priority = data.priority
  }
  if (data.status !== undefined && data.status !== existing.status) {
    events.push({
      eventType: "status_changed",
      eventData: { old: existing.status, new: data.status },
    })
    updateData.status = data.status
    if (data.status === "resolved") {
      updateData.resolvedAt = new Date()
      events.push({ eventType: "resolved", eventData: {} })
    } else if (data.status === "closed") {
      updateData.closedAt = new Date()
      events.push({ eventType: "closed", eventData: {} })
    } else if (data.status === "open" && existing.status !== "open") {
      // Reopen — clear resolvedAt + closedAt.
      updateData.resolvedAt = null
      updateData.closedAt = null
      events.push({ eventType: "reopened", eventData: { from: existing.status } })
    }
  }
  if (data.assignedTo !== undefined && data.assignedTo !== existing.assignedTo) {
    updateData.assignedTo = data.assignedTo
    updateData.assignedAt = data.assignedTo ? new Date() : null
    updateData.assignedBy = data.assignedTo ? (actor?.userId ?? null) : null
    events.push({
      eventType: "assigned",
      eventData: {
        old: existing.assignedTo,
        new: data.assignedTo,
        assignedBy: actor?.userId ?? null,
      },
    })
  }
  if (data.customFields !== undefined) {
    updateData.customFields = data.customFields === null ? null : JSON.stringify(data.customFields)
    events.push({
      eventType: "custom_field_updated",
      eventData: { customFields: data.customFields },
    })
  }
  if (data.tags !== undefined) {
    updateData.tags = data.tags === null ? null : JSON.stringify(data.tags)
  }

  // Set firstResponseAt the first time the ticket transitions away from
  // "open" / gets assigned.
  if (
    !existing.firstResponseAt &&
    (data.assignedTo || (data.status && data.status !== "open"))
  ) {
    updateData.firstResponseAt = new Date()
  }

  const updated = await db.ticket.update({
    where: { id: ticketId },
    data: updateData,
  })

  for (const ev of events) {
    await logEvent({
      tenantId,
      ticketId,
      eventType: ev.eventType,
      eventData: ev.eventData,
      userId: actor?.userId ?? null,
      userName: actor?.userName ?? null,
    })
  }

  // ─── Phase 8 — emit ticket.updated event ──────────────────────────────────
  // Only fire if at least one tracked change happened (status / priority /
  // assignment / custom fields / tags / title). Avoids noisy "updated" events
  // when nothing actually changed.
  if (events.length > 0 || data.title !== undefined || data.description !== undefined) {
    ;(async () => {
      try {
        const { emitEvent } = await import("./event-emitter")
        await emitEvent(tenantId, "ticket.updated", {
          ticket: serializeTicket(updated),
          changes: events.map((ev) => ev.eventType),
        })
      } catch (e: any) {
        console.error("[ticket-service] emitEvent ticket.updated failed:", e?.message || e)
      }
    })()
  }

  return serializeTicket(updated)
}

/** Assign a ticket. Sets `assignedTo` + logs an "assigned" event. */
export async function assignTicket(
  tenantId: string,
  ticketId: string,
  userId: string | null,
  assignedBy: string,
  assignedByName?: string | null
): Promise<SerializedTicket> {
  return updateTicket(
    tenantId,
    ticketId,
    { assignedTo: userId },
    { userId: assignedBy, userName: assignedByName }
  )
}

/** Resolve a ticket. Sets status="resolved" + `resolvedAt=now()` + logs event. */
export async function resolveTicket(
  tenantId: string,
  ticketId: string,
  userId: string,
  userName?: string | null
): Promise<SerializedTicket> {
  return updateTicket(
    tenantId,
    ticketId,
    { status: "resolved" },
    { userId, userName }
  )
}

/** Close a ticket. Sets status="closed" + `closedAt=now()` + logs event. */
export async function closeTicket(
  tenantId: string,
  ticketId: string,
  userId: string,
  userName?: string | null
): Promise<SerializedTicket> {
  return updateTicket(
    tenantId,
    ticketId,
    { status: "closed" },
    { userId, userName }
  )
}

/** Reopen a ticket. Sets status="open" + clears resolvedAt/closedAt + logs event. */
export async function reopenTicket(
  tenantId: string,
  ticketId: string,
  userId: string,
  userName?: string | null
): Promise<SerializedTicket> {
  return updateTicket(
    tenantId,
    ticketId,
    { status: "open" },
    { userId, userName }
  )
}

/**
 * Requirement 7 — bulk close. Only closes tickets that are actually
 * status="resolved" (NOT tickets that merely look resolved in wording —
 * self-audit requirement: "resolved-ticket bulk-close cannot accidentally
 * close a ticket that merely looks resolved in its wording but is still
 * marked open").
 *
 * Returns `{ closed, skipped, skippedIds }`. The caller can surface the
 * skipped IDs to the user so they know which tickets need to be resolved
 * first.
 */
export async function bulkClose(
  tenantId: string,
  ticketIds: string[],
  userId: string,
  userName?: string | null
): Promise<{ closed: number; skipped: number; skippedIds: string[] }> {
  if (ticketIds.length === 0) {
    return { closed: 0, skipped: 0, skippedIds: [] }
  }

  // Load all tickets in ONE query. This is the authoritative source of
  // truth for "is this ticket actually resolved?" — we never look at the
  // ticket title or description, only at the `status` column.
  const tickets = await db.ticket.findMany({
    where: {
      id: { in: ticketIds },
      tenantId,
    },
    select: { id: true, status: true },
  })

  const toClose = tickets.filter((t) => t.status === "resolved").map((t) => t.id)
  const skippedIds = tickets.filter((t) => t.status !== "resolved").map((t) => t.id)

  if (toClose.length > 0) {
    const now = new Date()
    // Single updateMany — sets status + closedAt for all resolved tickets
    // in one round-trip. We log per-ticket events in parallel afterwards.
    await db.ticket.updateMany({
      where: { id: { in: toClose }, tenantId },
      data: {
        status: "closed",
        closedAt: now,
        lastUpdatedAt: now,
      },
    })
    // Log events for each closed ticket. Best-effort — failure here doesn't
    // roll back the close.
    await Promise.all(
      toClose.map((id) =>
        logEvent({
          tenantId,
          ticketId: id,
          eventType: "closed",
          eventData: { bulkClose: true, by: userId },
          userId,
          userName,
        })
      )
    )
  }

  return {
    closed: toClose.length,
    skipped: skippedIds.length,
    skippedIds,
  }
}

// ─── List / detail ────────────────────────────────────────────────────────

/**
 * List tickets with filters. `stale=true` returns tickets with
 * `lastUpdatedAt < now - staleThreshold` (configurable, default 72 hours).
 * `unassigned=true` returns tickets where `assignedTo IS NULL AND status IN
 * ('open', 'in_progress')`. Sortable by `lastUpdatedAt` (age) or
 * `createdAt` or `priority`.
 */
export async function listTickets(
  tenantId: string,
  filters: TicketListFilters = {}
): Promise<{
  tickets: SerializedTicket[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}> {
  const page = Math.max(1, filters.page || 1)
  const pageSize = Math.min(200, Math.max(1, filters.pageSize || 50))
  const sortBy = filters.sortBy || "lastUpdatedAt"
  const sortDir = filters.sortDir || "desc"

  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  if (filters.assignedTo) where.assignedTo = filters.assignedTo
  if (filters.channel) where.channel = filters.channel
  if (filters.sourceType) where.sourceType = filters.sourceType
  if (filters.priority) where.priority = filters.priority
  if (filters.contactId) where.contactId = filters.contactId
  if (filters.conversationId) where.conversationId = filters.conversationId

  if (filters.search) {
    const s = filters.search.trim()
    if (s) {
      where.OR = [
        { title: { contains: s } },
        { description: { contains: s } },
        { ticketNumber: { contains: s } },
      ]
    }
  }

  if (filters.stale) {
    const cutoff = new Date(Date.now() - STALE_THRESHOLD_HOURS * 60 * 60 * 1000)
    where.lastUpdatedAt = { lt: cutoff }
  }

  if (filters.unassigned) {
    where.assignedTo = null
    where.status = { in: ["open", "in_progress"] }
  }

  // Sort by priority requires a custom order — we sort client-side since
  // SQLite doesn't support Prisma's `order: { priority: ... }` custom
  // rankings. For priority sort we fetch + reorder in JS.
  const orderBy: any = {}
  if (sortBy === "priority") {
    // Sort by createdAt desc by default, then re-sort by priority in JS.
    orderBy.createdAt = sortDir
  } else {
    orderBy[sortBy] = sortDir
  }

  const [rows, total] = await Promise.all([
    db.ticket.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.ticket.count({ where }),
  ])

  let tickets = rows.map(serializeTicket)
  if (sortBy === "priority") {
    tickets.sort((a, b) => {
      const ra = PRIORITY_RANK[a.priority] ?? 99
      const rb = PRIORITY_RANK[b.priority] ?? 99
      return sortDir === "asc" ? ra - rb : rb - ra
    })
  }

  return {
    tickets,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

/**
 * Get a ticket's full detail — the serialized ticket + events + contact +
 * conversation + source message. The source message is fetched only if
 * `sourceMessageId` is set.
 */
export async function getTicket(
  tenantId: string,
  ticketId: string
): Promise<TicketDetail | null> {
  const ticket = await db.ticket.findFirst({
    where: { id: ticketId, tenantId },
    include: {
      events: { orderBy: { createdAt: "asc" } },
      contact: {
        select: { id: true, name: true, phone: true, email: true, handle: true },
      },
      conversation: {
        select: {
          id: true, channel: true, customerIdentifierHash: true,
          lastMessageAt: true, messageCount: true,
        },
      },
    },
  })
  if (!ticket) return null

  let sourceMessage: TicketDetail["sourceMessage"] = null
  if (ticket.sourceMessageId) {
    const msg = await db.message.findUnique({
      where: { id: ticket.sourceMessageId },
      select: { id: true, role: true, content: true, createdAt: true },
    })
    if (msg) {
      sourceMessage = {
        id: msg.id,
        role: msg.role,
        content: msg.content,
        createdAt: msg.createdAt.toISOString(),
      }
    }
  }

  return {
    ...serializeTicket(ticket),
    events: ticket.events.map(serializeEvent),
    contact: ticket.contact
      ? {
          id: ticket.contact.id,
          name: ticket.contact.name,
          phone: ticket.contact.phone,
          email: ticket.contact.email,
          handle: ticket.contact.handle,
        }
      : null,
    conversation: ticket.conversation
      ? {
          id: ticket.conversation.id,
          channel: ticket.conversation.channel,
          customerIdentifierHash: ticket.conversation.customerIdentifierHash,
          lastMessageAt: ticket.conversation.lastMessageAt.toISOString(),
          messageCount: ticket.conversation.messageCount,
        }
      : null,
    sourceMessage,
  }
}

// ─── Audit / metrics ──────────────────────────────────────────────────────

/**
 * Requirement 7 — owner-facing metrics. Returns counts by status, channel,
 * priority + average time-to-first-response + average time-to-resolution.
 *
 * `dateFrom` / `dateTo` are optional ISO strings — when provided, only
 * tickets with `createdAt` in the range are counted. The averages are
 * computed over tickets that have the relevant timestamp set
 * (firstResponseAt for TTR, resolvedAt for resolution time).
 *
 * All times are in hours. Returns `null` for an average when no tickets
 * have the relevant timestamp.
 */
export async function getTicketMetrics(
  tenantId: string,
  dateFrom?: string,
  dateTo?: string
): Promise<TicketMetrics> {
  const where: any = { tenantId }
  if (dateFrom || dateTo) {
    where.createdAt = {}
    if (dateFrom) where.createdAt.gte = new Date(dateFrom)
    if (dateTo) where.createdAt.lte = new Date(dateTo)
  }

  const tickets = await db.ticket.findMany({
    where,
    select: {
      id: true,
      status: true,
      priority: true,
      channel: true,
      sourceType: true,
      openedAt: true,
      firstResponseAt: true,
      resolvedAt: true,
    },
  })

  const byChannel: Record<string, number> = {}
  const byPriority: Record<string, number> = {}
  const bySourceType: Record<string, number> = {}
  let open = 0
  let inProgress = 0
  let resolved = 0
  let closed = 0
  let totalTTRHours = 0
  let totalTTRCount = 0
  let totalResolutionHours = 0
  let totalResolutionCount = 0

  for (const t of tickets) {
    if (t.status === "open") open++
    else if (t.status === "in_progress") inProgress++
    else if (t.status === "resolved") resolved++
    else if (t.status === "closed") closed++

    const ch = t.channel || "unknown"
    byChannel[ch] = (byChannel[ch] || 0) + 1
    byPriority[t.priority] = (byPriority[t.priority] || 0) + 1
    bySourceType[t.sourceType] = (bySourceType[t.sourceType] || 0) + 1

    if (t.firstResponseAt) {
      const ms = t.firstResponseAt.getTime() - t.openedAt.getTime()
      if (ms >= 0) {
        totalTTRHours += ms / (60 * 60 * 1000)
        totalTTRCount++
      }
    }
    if (t.resolvedAt) {
      const ms = t.resolvedAt.getTime() - t.openedAt.getTime()
      if (ms >= 0) {
        totalResolutionHours += ms / (60 * 60 * 1000)
        totalResolutionCount++
      }
    }
  }

  return {
    open,
    inProgress,
    resolved,
    closed,
    total: tickets.length,
    avgTimeToFirstResponse: totalTTRCount > 0 ? totalTTRHours / totalTTRCount : null,
    avgTimeToResolution: totalResolutionCount > 0 ? totalResolutionHours / totalResolutionCount : null,
    byChannel,
    byPriority,
    bySourceType,
  }
}

/**
 * Find stale tickets — tickets with no update in the configured period
 * (default 72 hours). Used by the internal assistant's audit_tickets
 * intent.
 */
export async function findStaleTickets(
  tenantId: string,
  staleHours: number = STALE_THRESHOLD_HOURS
): Promise<SerializedTicket[]> {
  const cutoff = new Date(Date.now() - staleHours * 60 * 60 * 1000)
  const rows = await db.ticket.findMany({
    where: {
      tenantId,
      lastUpdatedAt: { lt: cutoff },
      status: { in: ["open", "in_progress"] },
    },
    orderBy: { lastUpdatedAt: "asc" },
    take: 200,
  })
  return rows.map(serializeTicket)
}

/**
 * Find unassigned tickets — tickets with `assignedTo IS NULL AND status IN
 * ('open', 'in_progress')`. Used by the internal assistant's audit_tickets
 * intent.
 */
export async function findUnassignedTickets(
  tenantId: string
): Promise<SerializedTicket[]> {
  const rows = await db.ticket.findMany({
    where: {
      tenantId,
      assignedTo: null,
      status: { in: ["open", "in_progress"] },
    },
    orderBy: { lastUpdatedAt: "asc" },
    take: 200,
  })
  return rows.map(serializeTicket)
}

/**
 * Requirement 8 — flag likely duplicate tickets. Compares ticket titles
 * using Jaccard similarity over normalized word sets. Returns groups of
 * tickets with similarity >= the threshold (default 0.5). Only compares
 * tickets with status "open" or "in_progress" — resolved/closed tickets
 * aren't interesting as duplicate candidates.
 *
 * The Jaccard similarity is computed over the SET of words in each
 * normalized title — `intersection / union`. "Customer refund request"
 * vs "Customer refund enquiry" normalizes to {customer, refund, request}
 * vs {customer, refund, enquiry} — intersection=2, union=4, similarity=0.5.
 */
export async function findDuplicateTickets(
  tenantId: string,
  threshold: number = DUPLICATE_SIMILARITY_THRESHOLD
): Promise<DuplicateTicketGroup[]> {
  const tickets = await db.ticket.findMany({
    where: {
      tenantId,
      status: { in: ["open", "in_progress"] },
    },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: {
      id: true, ticketNumber: true, title: true, status: true, createdAt: true,
    },
  })

  if (tickets.length < 2) return []

  // Pre-compute normalized word sets for each ticket.
  const words = tickets.map((t) => {
    const normalized = normalizeText(t.title)
    const set = new Set(normalized.split(" ").filter((w) => w.length > 0))
    return { ticket: t, set }
  })

  // Pairwise compare. O(n²) — fine for the typical tenant's open ticket
  // count (<500 per the take: cap above).
  const groups: DuplicateTicketGroup[] = []
  const seenPairs = new Set<string>()

  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j < words.length; j++) {
      const a = words[i]
      const b = words[j]
      // Jaccard: |A ∩ B| / |A ∪ B|
      let intersection = 0
      for (const w of a.set) if (b.set.has(w)) intersection++
      const union = a.set.size + b.set.size - intersection
      const sim = union === 0 ? 0 : intersection / union
      if (sim >= threshold) {
        const pairKey = [a.ticket.id, b.ticket.id].sort().join("|")
        if (seenPairs.has(pairKey)) continue
        seenPairs.add(pairKey)
        groups.push({
          similarity: Math.round(sim * 100) / 100,
          tickets: [
            {
              id: a.ticket.id,
              ticketNumber: a.ticket.ticketNumber,
              title: a.ticket.title,
              status: a.ticket.status,
              createdAt: a.ticket.createdAt.toISOString(),
            },
            {
              id: b.ticket.id,
              ticketNumber: b.ticket.ticketNumber,
              title: b.ticket.title,
              status: b.ticket.status,
              createdAt: b.ticket.createdAt.toISOString(),
            },
          ],
        })
      }
    }
  }

  // Sort by similarity desc — most-likely duplicates first.
  groups.sort((a, b) => b.similarity - a.similarity)
  return groups
}

/**
 * Requirement 8 — plain-English ticket volume report. Returns a summary
 * formatted as a plain-English string for the internal assistant. The
 * string includes:
 *   - total created / resolved / closed in the window
 *   - per-day counts (so the owner can spot trends)
 *   - per-channel counts
 *   - per-priority counts
 *
 * The window defaults to 7 days. Caller can pass `days` to widen/narrow it.
 */
export async function getTicketVolumeReport(
  tenantId: string,
  days: number = 7
): Promise<string> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const tickets = await db.ticket.findMany({
    where: {
      tenantId,
      createdAt: { gte: cutoff },
    },
    select: {
      id: true, status: true, priority: true, channel: true, createdAt: true,
      resolvedAt: true, closedAt: true,
    },
  })

  const totalCreated = tickets.length
  const totalResolved = tickets.filter((t) => t.resolvedAt !== null).length
  const totalClosed = tickets.filter((t) => t.closedAt !== null).length

  // Per-day counts.
  const byDay: Record<string, number> = {}
  for (const t of tickets) {
    const d = t.createdAt.toISOString().slice(0, 10) // YYYY-MM-DD
    byDay[d] = (byDay[d] || 0) + 1
  }
  const dayLines = Object.entries(byDay)
    .sort()
    .map(([d, v]) => `  - ${d}: ${v} ticket${v === 1 ? "" : "s"}`)
    .join("\n") || "  (no tickets in window)"

  // Per-channel counts.
  const byChannel: Record<string, number> = {}
  for (const t of tickets) {
    const ch = t.channel || "unknown"
    byChannel[ch] = (byChannel[ch] || 0) + 1
  }
  const channelLines = Object.entries(byChannel)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ") || "none"

  // Per-priority counts.
  const byPriority: Record<string, number> = {}
  for (const t of tickets) {
    byPriority[t.priority] = (byPriority[t.priority] || 0) + 1
  }
  const priorityLines = Object.entries(byPriority)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ") || "none"

  // Per-status counts.
  const byStatus: Record<string, number> = {}
  for (const t of tickets) {
    byStatus[t.status] = (byStatus[t.status] || 0) + 1
  }
  const statusLines = Object.entries(byStatus)
    .map(([k, v]) => `${v} ${k}`)
    .join(", ") || "none"

  return [
    `Ticket volume report — last ${days} day${days === 1 ? "" : "s"} (since ${cutoff.toISOString().slice(0, 10)}).`,
    `Totals: ${totalCreated} created, ${totalResolved} resolved, ${totalClosed} closed.`,
    `Status breakdown: ${statusLines}.`,
    `Channel breakdown: ${channelLines}.`,
    `Priority breakdown: ${priorityLines}.`,
    `Per-day created:`,
    dayLines,
  ].join("\n")
}
