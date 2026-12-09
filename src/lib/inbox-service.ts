// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — UNIFIED INBOX SERVICE
// Single entry point for every inbox query. Enforces access scoping (channel +
// label filtering), phone-number masking, read-state tracking, and event
// emission to the SSE bus.
//
// SECURITY CONTRACT — every list / detail query MUST go through
// `applyUserScope()` so a scoped-out teammate CANNOT reach a hidden
// conversation by direct API request. The scope is applied to the Prisma
// WHERE clause, not just hidden from the UI.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import type { AuthContext, UserScope } from "./api-helpers"
import { emitInboxEvent } from "./inbox-event-bus"
import { pickNextRoundRobinAssignee } from "./round-robin"

// ─── Scope helpers ──────────────────────────────────────────────────────────

export function isOwner(ctx: AuthContext): boolean {
  return ctx.user.role === "owner" || ctx.user.scope === null
}

/**
 * Build the Prisma `where` fragment that enforces the calling user's scope.
 * Owners (or scope=null) get no restrictions.
 *
 * For scoped teammates we filter on:
 *   - allowedChannelIds: only conversations whose connectedChannelId is in the
 *     list (or null for legacy/demo conversations, which are always visible).
 *   - allowedLabelIds: only conversations whose label links include at least
 *     one allowed label. (When allowedLabelIds is null → all labels allowed.)
 *
 * `null` for a list field means "no restriction". An empty array means "no
 * access at all" — useful for revoke-style scoping.
 */
export function applyUserScope(
  ctx: AuthContext,
  base: Record<string, unknown> = {}
): Record<string, unknown> {
  if (isOwner(ctx)) return { ...base, tenantId: ctx.tenant.id }
  const scope: UserScope = ctx.user.scope || {
    allowedChannelIds: null,
    allowedLabelIds: null,
    maskPhoneNumbers: false,
    canSendReplies: true,
    canManageTeam: false,
    canUseBulkActions: true,
  }
  const where: Record<string, unknown> = { ...base, tenantId: ctx.tenant.id }
  // Channel scoping — null channel conversations (legacy/demo) are always
  // visible so the teammate can still see the demo conversation thread.
  if (scope.allowedChannelIds !== null) {
    where.OR = [
      { connectedChannelId: { in: scope.allowedChannelIds } },
      { connectedChannelId: null },
    ]
  }
  // Label scoping — only conversations tagged with at least one allowed label.
  if (scope.allowedLabelIds !== null && scope.allowedLabelIds.length > 0) {
    where.labelLinks = { some: { labelId: { in: scope.allowedLabelIds } } }
  } else if (scope.allowedLabelIds !== null && scope.allowedLabelIds.length === 0) {
    // Empty array → no access. Force empty result set.
    where.id = "__no_access__"
  }
  return where
}

/**
 * Same as applyUserScope but for a SINGLE conversation lookup. Returns null
 * if the user has no access (caller should return 403 to the client).
 */
export async function assertCanAccessConversation(
  ctx: AuthContext,
  conversationId: string
): Promise<boolean> {
  const where = applyUserScope(ctx, { id: conversationId })
  const count = await db.conversation.count({ where })
  return count > 0
}

// ─── Phone masking ─────────────────────────────────────────────────────────

/**
 * Mask a phone number per the user's scope.
 *   "+919876543210" → "+91*****43210"
 *   "919876543210"  → "91*****43210"
 *   "9876543210"    → "*****43210"
 *
 * We keep the country code (if any) + the last 5 digits, masking everything
 * in between with 5 asterisks. The masking is server-side — the API returns
 * already-masked numbers when the user's scope has `maskPhoneNumbers: true`.
 * The frontend can also re-verify no unmasked numbers leak.
 */
export function maskPhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  const digits = raw.replace(/[^0-9]/g, "")
  if (digits.length < 8) return raw // too short to mask meaningfully
  // Heuristic: if length > 10, treat the leading digits as country code.
  const keep = digits.slice(-5)
  if (digits.length > 10) {
    const cc = digits.slice(0, digits.length - 10)
    return `+${cc}*****${keep}`
  }
  return `*****${keep}`
}

/**
 * Apply phone masking to a string based on the user's scope. The function is
 * a no-op for owners / scopes without `maskPhoneNumbers`.
 */
export function maybeMaskPhone(
  ctx: AuthContext,
  raw: string | null | undefined
): string | null {
  if (!raw) return null
  if (isOwner(ctx)) return raw
  if (ctx.user.scope?.maskPhoneNumbers) return maskPhone(raw)
  return raw
}

// ─── Conversation list/detail ───────────────────────────────────────────────

export interface ConversationListFilters {
  search?: string
  channel?: string
  connectedChannelId?: string
  assignedTo?: string // userId or "unassigned" / "me"
  labelId?: string
  archived?: boolean
  escalated?: boolean
  page?: number
  pageSize?: number
}

export interface ConversationListItem {
  id: string
  channel: string
  sessionId: string
  connectedChannelId: string | null
  connectedChannel: {
    id: string
    type: string
    label: string | null
    phoneNumber: string | null
    accountUsername: string | null
  } | null
  startedAt: string
  lastMessageAt: string
  messageCount: number
  escalated: boolean
  resolved: boolean
  chatbotName: string
  preview: string
  assignedTo: string | null
  assignedToName: string | null
  isArchived: boolean
  labels: { id: string; name: string; color: string }[]
  unreadCount: number // for the calling user
  customerName: string | null
  customerPhone: string | null
  customerHandle: string | null
  customerEmail: string | null
}

export async function listConversations(
  ctx: AuthContext,
  filters: ConversationListFilters
): Promise<{ conversations: ConversationListItem[]; total: number; page: number; pageSize: number; totalPages: number }> {
  const page = filters.page || 1
  const pageSize = Math.min(50, filters.pageSize || 20)

  const where = applyUserScope(ctx)
  if (filters.channel) where.channel = filters.channel
  if (filters.connectedChannelId) where.connectedChannelId = filters.connectedChannelId
  if (filters.escalated) where.escalated = true
  if (filters.archived !== undefined) where.isArchived = filters.archived
  else where.isArchived = false // default: hide archived
  if (filters.assignedTo === "unassigned") where.assignedTo = null
  else if (filters.assignedTo === "me") where.assignedTo = ctx.user.id
  else if (filters.assignedTo) where.assignedTo = filters.assignedTo
  if (filters.labelId) where.labelLinks = { some: { labelId: filters.labelId } }
  if (filters.search) {
    where.OR = [
      { sessionId: { contains: filters.search } },
      { messages: { some: { content: { contains: filters.search } } } },
      { contact: { OR: [
        { name: { contains: filters.search } },
        { phone: { contains: filters.search } },
        { email: { contains: filters.search } },
        { handle: { contains: filters.search } },
      ] } },
    ]
  }

  const [conversations, total] = await Promise.all([
    db.conversation.findMany({
      where,
      orderBy: { lastMessageAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        chatbot: { select: { name: true } },
        connectedChannel: {
          select: { id: true, type: true, label: true, phoneNumber: true, accountUsername: true },
        },
        contact: {
          select: { id: true, name: true, phone: true, email: true, handle: true },
        },
        labelLinks: { include: { label: { select: { id: true, name: true, color: true } } } },
        messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, role: true, senderType: true } },
        assignedToUser: { select: { id: true, name: true, email: true } },
      },
    }),
    db.conversation.count({ where }),
  ])

  // Read state per-user — we look up ConversationRead for each conversation.
  const convIds = conversations.map((c) => c.id)
  const readStates = await db.conversationRead.findMany({
    where: { conversationId: { in: convIds }, userId: ctx.user.id },
    select: { conversationId: true, unreadCount: true },
  })
  const unreadByConv = new Map<string, number>()
  for (const rs of readStates) unreadByConv.set(rs.conversationId, rs.unreadCount || 0)

  const items: ConversationListItem[] = conversations.map((c) => {
    const lastMsg = c.messages[0]
    const preview = lastMsg?.content?.slice(0, 80) || ""
    return {
      id: c.id,
      channel: c.channel,
      sessionId: c.sessionId,
      connectedChannelId: c.connectedChannelId,
      connectedChannel: c.connectedChannel
        ? {
            id: c.connectedChannel.id,
            type: c.connectedChannel.type,
            label: c.connectedChannel.label,
            phoneNumber: maybeMaskPhone(ctx, c.connectedChannel.phoneNumber),
            accountUsername: c.connectedChannel.accountUsername,
          }
        : null,
      startedAt: c.startedAt.toISOString(),
      lastMessageAt: c.lastMessageAt.toISOString(),
      messageCount: c.messageCount,
      escalated: c.escalated,
      resolved: c.resolved,
      chatbotName: c.chatbot.name,
      preview,
      assignedTo: c.assignedTo,
      assignedToName: c.assignedToUser?.name || c.assignedToUser?.email || null,
      isArchived: c.isArchived,
      labels: c.labelLinks.map((l) => ({ id: l.label.id, name: l.label.name, color: l.label.color })),
      unreadCount: unreadByConv.get(c.id) || 0,
      customerName: c.contact?.name || null,
      customerPhone: maybeMaskPhone(ctx, c.contact?.phone) || null,
      customerHandle: c.contact?.handle || null,
      customerEmail: c.contact?.email || null,
    }
  })

  return {
    conversations: items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

export interface ConversationDetail {
  id: string
  channel: string
  sessionId: string
  connectedChannelId: string | null
  connectedChannel: {
    id: string
    type: string
    label: string | null
    phoneNumber: string | null
    accountUsername: string | null
  } | null
  startedAt: string
  lastMessageAt: string
  messageCount: number
  escalated: boolean
  resolved: boolean
  chatbotName: string
  assignedTo: string | null
  assignedToName: string | null
  isArchived: boolean
  labels: { id: string; name: string; color: string }[]
  customer: {
    id: string | null
    name: string | null
    phone: string | null
    email: string | null
    handle: string | null
    customFields: Record<string, unknown> | null
  }
  messages: Array<{
    id: string
    role: string
    content: string
    modelUsed: string | null
    responseMs: number
    cacheHit: boolean
    confidence: number | null
    knowledgeSource: string | null
    deliveryStatus: string | null
    senderType: string
    senderUserId: string | null
    senderName: string | null
    createdAt: string
  }>
  notes: Array<{
    id: string
    authorId: string | null
    authorName: string
    content: string
    createdAt: string
  }>
}

export async function getConversationDetail(
  ctx: AuthContext,
  conversationId: string
): Promise<ConversationDetail | null> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) return null

  const c = await db.conversation.findFirst({
    where: { id: conversationId, tenantId: ctx.tenant.id },
    include: {
      chatbot: { select: { name: true } },
      connectedChannel: { select: { id: true, type: true, label: true, phoneNumber: true, accountUsername: true } },
      contact: { select: { id: true, name: true, phone: true, email: true, handle: true, customFields: true } },
      labelLinks: { include: { label: { select: { id: true, name: true, color: true } } } },
      assignedToUser: { select: { id: true, name: true, email: true } },
      messages: { orderBy: { createdAt: "asc" } },
      privateNotes: { orderBy: { createdAt: "asc" } },
    },
  })
  if (!c) return null

  // Mark read for the calling user — sets unreadCount=0, lastReadAt=now.
  await db.conversationRead.upsert({
    where: { conversationId_userId: { conversationId: c.id, userId: ctx.user.id } },
    update: { lastReadAt: new Date(), unreadCount: 0 },
    create: { conversationId: c.id, userId: ctx.user.id, lastReadAt: new Date(), unreadCount: 0 },
  })

  // Resolve teammate display names for messages — single round-trip.
  const senderIds = Array.from(new Set(
    c.messages.filter((m) => m.senderUserId).map((m) => m.senderUserId!)
  ))
  const senders = senderIds.length
    ? await db.user.findMany({ where: { id: { in: senderIds } }, select: { id: true, name: true, email: true } })
    : []
  const senderMap = new Map(senders.map((s) => [s.id, s.name || s.email]))

  return {
    id: c.id,
    channel: c.channel,
    sessionId: c.sessionId,
    connectedChannelId: c.connectedChannelId,
    connectedChannel: c.connectedChannel
      ? {
          id: c.connectedChannel.id,
          type: c.connectedChannel.type,
          label: c.connectedChannel.label,
          phoneNumber: maybeMaskPhone(ctx, c.connectedChannel.phoneNumber),
          accountUsername: c.connectedChannel.accountUsername,
        }
      : null,
    startedAt: c.startedAt.toISOString(),
    lastMessageAt: c.lastMessageAt.toISOString(),
    messageCount: c.messageCount,
    escalated: c.escalated,
    resolved: c.resolved,
    chatbotName: c.chatbot.name,
    assignedTo: c.assignedTo,
    assignedToName: c.assignedToUser?.name || c.assignedToUser?.email || null,
    isArchived: c.isArchived,
    labels: c.labelLinks.map((l) => ({ id: l.label.id, name: l.label.name, color: l.label.color })),
    customer: c.contact
      ? {
          id: c.contact.id,
          name: c.contact.name,
          phone: maybeMaskPhone(ctx, c.contact.phone),
          email: c.contact.email,
          handle: c.contact.handle,
          customFields: c.contact.customFields ? JSON.parse(c.contact.customFields) : null,
        }
      : { id: null, name: null, phone: null, email: null, handle: null, customFields: null },
    messages: c.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      modelUsed: m.modelUsed,
      responseMs: m.responseMs,
      cacheHit: m.cacheHit,
      confidence: m.confidence,
      knowledgeSource: m.knowledgeSource,
      deliveryStatus: m.deliveryStatus,
      senderType: m.senderType,
      senderUserId: m.senderUserId,
      senderName: m.senderUserId ? senderMap.get(m.senderUserId) || null : null,
      createdAt: m.createdAt.toISOString(),
    })),
    notes: c.privateNotes.map((n) => ({
      id: n.id,
      authorId: n.authorId,
      authorName: n.authorName,
      content: n.content,
      createdAt: n.createdAt.toISOString(),
    })),
  }
}

// ─── Reply + Note ───────────────────────────────────────────────────────────

/**
 * Send a reply through the actual channel. Persists a Message row with
 * senderType="teammate" + emits a new_message event. The actual platform
 * send (WhatsApp API / Instagram send API / website widget push) is delegated
 * to the channel adapter; here we only persist + emit. Phase 2 wires the
 * adapter; the API route may stub the actual platform send for demo channels.
 */
export async function sendReply(
  ctx: AuthContext,
  conversationId: string,
  content: string,
  options: { mediaUrl?: string } = {}
): Promise<{ message: any; channelDispatch?: { sent: boolean; reason?: string; detail?: string } | null }> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  // Capability check — scoped teammates without canSendReplies cannot reply.
  if (!isOwner(ctx) && ctx.user.scope?.canSendReplies === false) {
    throw new Error("Your scope does not allow sending replies")
  }
  if (!content || !content.trim()) {
    throw new Error("Reply content is required")
  }

  // Look up the conversation + the sender's display name in one round trip.
  const [conversation, sender] = await Promise.all([
    db.conversation.findFirst({
      where: { id: conversationId, tenantId: ctx.tenant.id },
      select: { id: true, channel: true, connectedChannelId: true, contactId: true, lastMessageAt: true, messageCount: true },
    }),
    db.user.findUnique({ where: { id: ctx.user.id }, select: { name: true, email: true } }),
  ])
  if (!conversation) throw new Error("Conversation not found")

  const message = await db.message.create({
    data: {
      conversationId: conversation.id,
      role: "assistant", // teammate replies appear as "assistant" role for chat history continuity
      content: content.trim(),
      senderType: "teammate",
      senderUserId: ctx.user.id,
      deliveryStatus: "sent",
      knowledgeSource: "teammate",
    },
  })

  // Bump conversation lastMessageAt + messageCount.
  await db.conversation.update({
    where: { id: conversation.id },
    data: {
      lastMessageAt: new Date(),
      messageCount: { increment: 1 },
    },
  })

  // ─── Phase 8 — emit message.created event for the teammate reply ─────────
  // Private notes (addPrivateNote) deliberately do NOT emit — notes are
  // internal. This is the customer-facing reply → emit.
  ;(async () => {
    try {
      const { emitEvent } = await import("./event-emitter")
      await emitEvent(ctx.tenant.id, "message.created", {
        message: {
          id: message.id,
          conversationId: conversation.id,
          role: message.role,
          content: message.content,
          senderType: message.senderType,
          senderUserId: message.senderUserId,
          deliveryStatus: message.deliveryStatus,
          createdAt: message.createdAt.toISOString(),
        },
        conversation: {
          id: conversation.id,
          channel: conversation.channel,
        },
        channel: conversation.connectedChannelId
          ? { id: conversation.connectedChannelId }
          : null,
      })
    } catch (e: any) {
      console.error("[inbox-service] emitEvent message.created failed:", e?.message || e)
    }
  })()

  // ─── Phase 5 — Pause the AI agent on teammate reply ────────────────────
  // Requirement 6: when a teammate sends a reply, the AI must stop
  // responding to this conversation for the cooldown period (default 5
  // minutes). The AI auto-resumes after the cooldown elapses (via
  // resumeIfReady on the next inbound customer message) OR when the owner
  // manually resumes via the dashboard.
  //
  // This is fire-and-forget — a state-machine failure must NOT block the
  // teammate's reply (which is already persisted above). The suppression of
  // any in-flight AI response happens in the query route, which checks the
  // AI agent state after the response delay + before calling ragQuery.
  ;(async () => {
    try {
      const { pauseOnTeammateReply } = await import("./ai-agent-service")
      await pauseOnTeammateReply(ctx.tenant.id, conversation.id, ctx.user.id)
    } catch (e: any) {
      console.error("[inbox] pauseOnTeammateReply failed:", e?.message || e)
    }
  })()

  // Emit a new_message event to the SSE bus so any open inbox clients receive
  // it as genuine push (no polling).
  emitInboxEvent(ctx.tenant.id, {
    type: "new_message",
    conversationId: conversation.id,
    message: {
      id: message.id,
      role: message.role,
      content: message.content,
      senderType: message.senderType,
      senderUserId: message.senderUserId,
      senderName: sender?.name || sender?.email || null,
      deliveryStatus: message.deliveryStatus,
      createdAt: message.createdAt.toISOString(),
    },
  })

  // ─── Phase 7 — Safe-send routing (requirement 12 — no bypass) ──────────────
  // The teammate reply is persisted + emitted above. We ALSO need to push it
  // out to the actual channel (WhatsApp / Instagram / website) so the
  // customer receives it on the channel they used. Every outbound send
  // MUST go through safe-send-service.safeSend — no bypass. If safeSend
  // returns { sent: false }, the customer-facing channel send is dropped
  // with the reason logged, but the in-app message stays (the teammate
  // sees their own reply in the inbox; the customer just doesn't get the
  // push notification).
  //
  // Replies within an EXISTING conversation — isNewContact=false. This is
  // important for the new_chat_lock carve-out: even if the channel is
  // restricted from OPENING new chats, replies within existing
  // conversations are still allowed.
  let channelDispatchResult: { sent: boolean; reason?: string; detail?: string } | null = null
  const channelName = (conversation.channel as string) || "whatsapp"
  if (channelName === "whatsapp" || channelName === "whatsapp_qr" || channelName === "instagram") {
    try {
      // We need the actual customer phone — the conversation hash doesn't
      // store it directly. Look it up from the linked Contact row.
      const linkedContact = conversation.contactId
        ? await db.contact.findFirst({
            where: { tenantId: ctx.tenant.id, id: conversation.contactId },
            select: { phone: true, name: true },
          })
        : null
      const recipientPhone = linkedContact?.phone || null
      if (recipientPhone) {
        const { safeSend } = await import("./safe-send-service")
        const result = await safeSend(ctx.tenant.id, {
          to: recipientPhone,
          message: content.trim(),
          channel: channelName === "whatsapp_qr" ? "whatsapp" : channelName,
          source: "manual_reply",
          conversationId: conversation.id,
          isNewContact: false, // existing conversation
          ...(conversation.connectedChannelId ? { connectedChannelId: conversation.connectedChannelId } : {}),
        })
        if (result.sent) {
          channelDispatchResult = { sent: true }
        } else {
          channelDispatchResult = {
            sent: false,
            reason: result.reason,
            detail:
              result.reason === "restricted"
                ? result.restrictionDetail || result.restrictionType || ""
                : undefined,
          }
          console.warn(
            `[inbox] manual reply blocked by safe-send (reason=${result.reason}) to ${recipientPhone}`,
          )
        }
      }
    } catch (e: any) {
      // Don't fail the whole reply if the safe-send dispatch fails — the
      // message is already persisted + emitted to the inbox.
      console.error("[inbox] safe-send dispatch failed:", e?.message || e)
      channelDispatchResult = { sent: false, reason: "dispatch_error", detail: e?.message || String(e) }
    }
  }

  return { message, channelDispatch: channelDispatchResult }
}

/**
 * Add a private internal note. Notes are NEVER sent to the customer — they're
 * persisted in a separate PrivateNote table and emitted as conversation_update
 * events (not new_message) so the SSE listener appends them to the notes panel
 * rather than the customer-facing thread.
 */
export async function addPrivateNote(
  ctx: AuthContext,
  conversationId: string,
  content: string
): Promise<{ note: any }> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")
  if (!content || !content.trim()) throw new Error("Note content is required")

  const sender = await db.user.findUnique({ where: { id: ctx.user.id }, select: { name: true, email: true } })
  const authorName = sender?.name || sender?.email || "Teammate"

  const note = await db.privateNote.create({
    data: {
      tenantId: ctx.tenant.id,
      conversationId,
      authorId: ctx.user.id,
      authorName,
      content: content.trim(),
    },
  })

  // Emit a conversation_update event with a "note_added" subtype — the SSE
  // listener appends the note to the notes panel + updates the conversation
  // row (no message thread update).
  emitInboxEvent(ctx.tenant.id, {
    type: "conversation_update",
    conversationId,
    update: {
      subtype: "note_added",
      note: {
        id: note.id,
        authorId: note.authorId,
        authorName: note.authorName,
        content: note.content,
        createdAt: note.createdAt.toISOString(),
      },
    },
  })

  return { note }
}

// ─── Assignment ─────────────────────────────────────────────────────────────

export async function assignConversation(
  ctx: AuthContext,
  conversationId: string,
  assigneeId: string | null // null = unassign
): Promise<{ assignedTo: string | null; assignedToName: string | null }> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  // Validate the assignee is a teammate in the same tenant + active.
  if (assigneeId) {
    const u = await db.user.findFirst({
      where: { id: assigneeId, tenantId: ctx.tenant.id, isActive: true },
      select: { id: true, name: true, email: true },
    })
    if (!u) throw new Error("Assignee not found or inactive")
  }

  const updated = await db.conversation.update({
    where: { id: conversationId },
    data: {
      assignedTo: assigneeId,
      assignedAt: assigneeId ? new Date() : null,
      assignedBy: assigneeId ? ctx.user.id : null,
    },
    include: { assignedToUser: { select: { id: true, name: true, email: true } } },
  })

  emitInboxEvent(ctx.tenant.id, {
    type: "conversation_update",
    conversationId,
    update: {
      subtype: "assigned",
      assignedTo: updated.assignedTo,
      assignedToName: updated.assignedToUser?.name || updated.assignedToUser?.email || null,
      assignedBy: ctx.user.id,
    },
  })

  return {
    assignedTo: updated.assignedTo,
    assignedToName: updated.assignedToUser?.name || updated.assignedToUser?.email || null,
  }
}

/**
 * Round-robin: pick the next teammate in the tenant (by createdAt order,
 * skipping the current assignee, inactive users, away teammates, and
 * teammates whose scope doesn't cover this conversation).
 * Phase 9: delegates to src/lib/round-robin.ts so the same availability +
 * scope filtering applies to the manual inbox button AND the automation engine.
 * Returns the picked user or null if no eligible teammates.
 */
export async function roundRobinAssign(
  ctx: AuthContext,
  conversationId: string
): Promise<{ assignedTo: string | null; assignedToName: string | null }> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  const current = await db.conversation.findFirst({
    where: { id: conversationId },
    select: { assignedTo: true },
  })
  const result = await pickNextRoundRobinAssignee({
    tenantId: ctx.tenant.id,
    conversationId,
    currentAssigneeId: current?.assignedTo ?? null,
  })
  if (!result.ok || !result.chosen) {
    return { assignedTo: null, assignedToName: null }
  }
  return assignConversation(ctx, conversationId, result.chosen.id)
}

// ─── Labels on conversations ────────────────────────────────────────────────

export async function addLabelToConversation(
  ctx: AuthContext,
  conversationId: string,
  labelId: string
): Promise<void> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")
  // Validate the label belongs to this tenant.
  const label = await db.conversationLabel.findFirst({
    where: { id: labelId, tenantId: ctx.tenant.id },
  })
  if (!label) throw new Error("Label not found")

  await db.conversationLabelLink.upsert({
    where: { conversationId_labelId: { conversationId, labelId } },
    update: {},
    create: { conversationId, labelId, assignedBy: ctx.user.id },
  })

  emitInboxEvent(ctx.tenant.id, {
    type: "conversation_update",
    conversationId,
    update: { subtype: "label_added", label: { id: label.id, name: label.name, color: label.color } },
  })
}

export async function removeLabelFromConversation(
  ctx: AuthContext,
  conversationId: string,
  labelId: string
): Promise<void> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  await db.conversationLabelLink.deleteMany({
    where: { conversationId, labelId },
  })

  emitInboxEvent(ctx.tenant.id, {
    type: "conversation_update",
    conversationId,
    update: { subtype: "label_removed", labelId },
  })
}

// ─── Archive ────────────────────────────────────────────────────────────────

export async function setArchived(
  ctx: AuthContext,
  conversationId: string,
  archived: boolean
): Promise<void> {
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  await db.conversation.update({
    where: { id: conversationId },
    data: { isArchived: archived },
  })

  emitInboxEvent(ctx.tenant.id, {
    type: "conversation_update",
    conversationId,
    update: { subtype: "archived", isArchived: archived },
  })
}

// ─── Bulk actions ──────────────────────────────────────────────────────────

export async function bulkApplyLabels(
  ctx: AuthContext,
  conversationIds: string[],
  labelIds: string[]
): Promise<{ updated: number }> {
  if (conversationIds.length === 0) return { updated: 0 }
  // Capability check.
  if (!isOwner(ctx) && ctx.user.scope?.canUseBulkActions === false) {
    throw new Error("Your scope does not allow bulk actions")
  }
  // Validate labels belong to tenant.
  if (labelIds.length > 0) {
    const labels = await db.conversationLabel.findMany({
      where: { id: { in: labelIds }, tenantId: ctx.tenant.id },
      select: { id: true },
    })
    if (labels.length !== labelIds.length) throw new Error("One or more labels not found")
  }

  // Get only conversations the user can access.
  const accessible = await db.conversation.findMany({
    where: applyUserScope(ctx, { id: { in: conversationIds } }),
    select: { id: true },
  })
  const allowedIds = new Set(accessible.map((c) => c.id))

  let updated = 0
  for (const convId of conversationIds) {
    if (!allowedIds.has(convId)) continue
    for (const labelId of labelIds) {
      await db.conversationLabelLink.upsert({
        where: { conversationId_labelId: { conversationId: convId, labelId } },
        update: {},
        create: { conversationId: convId, labelId, assignedBy: ctx.user.id },
      })
    }
    emitInboxEvent(ctx.tenant.id, {
      type: "conversation_update",
      conversationId: convId,
      update: { subtype: "labels_bulk_added", labelIds },
    })
    updated++
  }
  return { updated }
}

export async function bulkAssign(
  ctx: AuthContext,
  conversationIds: string[],
  assigneeId: string | null
): Promise<{ updated: number }> {
  if (conversationIds.length === 0) return { updated: 0 }
  if (!isOwner(ctx) && ctx.user.scope?.canUseBulkActions === false) {
    throw new Error("Your scope does not allow bulk actions")
  }
  if (assigneeId) {
    const u = await db.user.findFirst({
      where: { id: assigneeId, tenantId: ctx.tenant.id, isActive: true },
    })
    if (!u) throw new Error("Assignee not found or inactive")
  }

  const accessible = await db.conversation.findMany({
    where: applyUserScope(ctx, { id: { in: conversationIds } }),
    select: { id: true },
  })
  const allowedIds = accessible.map((c) => c.id)
  if (allowedIds.length === 0) return { updated: 0 }

  await db.conversation.updateMany({
    where: { id: { in: allowedIds } },
    data: {
      assignedTo: assigneeId,
      assignedAt: assigneeId ? new Date() : null,
      assignedBy: assigneeId ? ctx.user.id : null,
    },
  })
  for (const convId of allowedIds) {
    emitInboxEvent(ctx.tenant.id, {
      type: "conversation_update",
      conversationId: convId,
      update: { subtype: "assigned", assignedTo: assigneeId, assignedBy: ctx.user.id },
    })
  }
  return { updated: allowedIds.length }
}

export async function bulkArchive(
  ctx: AuthContext,
  conversationIds: string[],
  archived: boolean
): Promise<{ updated: number }> {
  if (conversationIds.length === 0) return { updated: 0 }
  if (!isOwner(ctx) && ctx.user.scope?.canUseBulkActions === false) {
    throw new Error("Your scope does not allow bulk actions")
  }
  const accessible = await db.conversation.findMany({
    where: applyUserScope(ctx, { id: { in: conversationIds } }),
    select: { id: true },
  })
  const allowedIds = accessible.map((c) => c.id)
  if (allowedIds.length === 0) return { updated: 0 }
  await db.conversation.updateMany({
    where: { id: { in: allowedIds } },
    data: { isArchived: archived },
  })
  for (const convId of allowedIds) {
    emitInboxEvent(ctx.tenant.id, {
      type: "conversation_update",
      conversationId: convId,
      update: { subtype: "archived", isArchived: archived },
    })
  }
  return { updated: allowedIds.length }
}

// ─── Teammates (for assignment dropdown) ─────────────────────────────────────

export async function listTeammates(ctx: AuthContext): Promise<{
  id: string
  name: string | null
  email: string
  role: string
  isActive: boolean
}[]> {
  const users = await db.user.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    select: { id: true, name: true, email: true, role: true, isActive: true },
  })
  return users
}
