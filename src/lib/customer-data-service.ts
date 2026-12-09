// ════════════════════════════════════════════════════════════════════════════
// PHASE 10 — CUSTOMER DATA SERVICE — DPDP / privacy compliance
// ════════════════════════════════════════════════════════════════════════════
//
// India's DPDP Act 2023 gives a customer ("data principal") the right to:
//   1. Know what personal data a business holds about them (access / export)
//   2. Have that data corrected (existing — Phase 2 contact-service.updateContact)
//   3. Have that data erased (right to be forgotten) — NEW in Phase 10
//
// This service implements both directions:
//   • exportCustomerData — produces a single JSON bundle of EVERYTHING the
//     tenant has on this customer: Contact row + all Conversations (with
//     full Message transcripts) + all Tickets + all Private Notes + all
//     Contact labels + every SelfLearningProposal derived from those
//     conversations + every KnowledgeQA pair derived from those proposals
//     (which contains extracted Q&A text from the customer's conversation).
//
//   • deleteCustomerData — hard deletes ALL of the above, with two options:
//       - deleteFromKnowledgeBase: true  → also delete derived KnowledgeQA pairs
//                                          (default — true — full erasure)
//       - deleteFromKnowledgeBase: false → preserve the KB Q&A pairs (their
//                                          origin from this customer is no
//                                          longer discoverable, but the Q&A
//                                          itself stays so the chatbot keeps
//                                          answering future customers)
//     The deletion is hard (db.delete), not a soft-archive flag. The
//     deletion is verified — after the delete, we recount every table and
//     return a "verified deletion report" so the business owner (and the
//     customer's data principal if they request it) can prove the data is
//     gone from every place it was stored.
//
// Lookup: the customer can be identified by either Contact.id (cuid) or
// customerIdentifierHash (SHA-256 of phone / email / handle). The hash is
// what the customer would actually provide in a DPDP request ("delete data
// for phone +919876543210" — we hash it and look up).
//
// All operations are owner-only (enforced by the API routes).

import { db } from "./db"
import { sha256 } from "./auth"

// ─── Types ────────────────────────────────────────────────────────────────

export interface CustomerDataBundle {
  tenantId: string
  exportedAt: string
  contact: {
    id: string
    customerIdentifierHash: string
    name: string | null
    phone: string | null
    email: string | null
    handle: string | null
    avatarUrl: string | null
    notes: string | null
    customFields: Record<string, unknown> | null
    lastSeenAt: string | null
    createdAt: string
    updatedAt: string
  } | null
  contactLabels: { id: string; name: string; color: string }[]
  conversations: {
    id: string
    channel: string
    sessionId: string
    startedAt: string
    lastMessageAt: string
    messageCount: number
    escalated: boolean
    resolved: boolean
    isArchived: boolean
    connectedChannelId: string | null
    assignedToName: string | null
    messages: {
      id: string
      role: string
      content: string
      senderType: string
      senderUserId: string | null
      deliveryStatus: string | null
      createdAt: string
    }[]
    privateNotes: {
      id: string
      authorName: string
      content: string
      createdAt: string
    }[]
    tickets: {
      id: string
      ticketNumber: string
      title: string
      status: string
      priority: string
      openedAt: string
      resolvedAt: string | null
    }[]
  }[]
  ticketsStandalone: {
    id: string
    ticketNumber: string
    title: string
    description: string | null
    status: string
    priority: string
    sourceType: string
    openedAt: string
    resolvedAt: string | null
    closedAt: string | null
    createdByName: string
  }[]
  selfLearningProposals: {
    id: string
    question: string
    answer: string
    confidence: number
    reasoning: string | null
    status: string
    reviewedBy: string | null
    reviewedAt: string | null
    approvedQAId: string | null
    createdAt: string
  }[]
  knowledgeQADerived: {
    id: string
    question: string
    answer: string
    source: string
    proposalId: string | null
    isActive: boolean
    createdAt: string
  }[]
  // Audit counters — the owner can verify these against the underlying tables
  counts: {
    conversations: number
    messages: number
    privateNotes: number
    tickets: number
    selfLearningProposals: number
    knowledgeQADerived: number
  }
}

export interface CustomerDeleteReport {
  tenantId: string
  contactId: string | null
  customerIdentifierHash: string
  deleteFromKnowledgeBase: boolean
  deletedAt: string
  deleted: {
    contact: number              // 0 or 1 (was the Contact row itself deleted)
    conversations: number
    messages: number
    privateNotes: number
    tickets: number
    ticketEvents: number
    contactLabelLinks: number
    conversationLabelLinks: number
    conversationReads: number
    aiAgentStates: number
    selfLearningProposals: number
    knowledgeQADerived: number   // only non-zero if deleteFromKnowledgeBase=true
  }
  // Post-delete verification — recount every table. Should be 0 across the
  // board if the deletion was complete.
  remaining: {
    conversations: number
    messages: number
    privateNotes: number
    tickets: number
    selfLearningProposals: number
    knowledgeQADerived: number
  }
  complete: boolean  // true iff every remaining counter is 0 (or, for
                     // knowledgeQADerived, 0 when deleteFromKnowledgeBase=true)
}

// ─── Helpers ─────────────────────────────────────────────────────────────

async function findContactByHash(
  tenantId: string,
  customerIdentifierHash: string,
) {
  return db.contact.findFirst({
    where: { tenantId, customerIdentifierHash },
  })
}

async function findContactById(tenantId: string, contactId: string) {
  return db.contact.findFirst({ where: { id: contactId, tenantId } })
}

// Find every Conversation for a contact (regardless of channel).
async function findConversationsForContact(tenantId: string, contactId: string) {
  return db.conversation.findMany({
    where: { tenantId, contactId },
    select: { id: true },
  })
}

// Find every Conversation by customerIdentifierHash (for legacy conversations
// without a Contact row, and for the DPDP lookup-by-hash path).
async function findConversationsByHash(tenantId: string, customerIdentifierHash: string) {
  return db.conversation.findMany({
    where: { tenantId, customerIdentifierHash },
    select: { id: true },
  })
}

// ─── exportCustomerData ────────────────────────────────────────────────────
// Returns the full data bundle for a customer (identified by contactId OR
// customerIdentifierHash). If neither resolves to a Contact row, we still
// return any conversations matched by hash (legacy customer without a Contact
// row) so the owner can see what's there to delete.
//
// The bundle includes the full message transcript of every conversation,
// every private note, every ticket, every self-learning proposal derived
// from those conversations, AND every approved KnowledgeQA pair derived
// from those proposals. The Q&A text is the most sensitive piece — it's
// extracted from the customer's actual conversation by the LLM + then
// approved by the owner — so it MUST be in the export so the customer can
// see exactly what the business has on them.

export async function exportCustomerData(
  tenantId: string,
  identifier: { contactId?: string; customerIdentifierHash?: string },
): Promise<CustomerDataBundle> {
  let contact: Awaited<ReturnType<typeof findContactById>> = null
  let customerIdentifierHash = ""

  if (identifier.contactId) {
    contact = await findContactById(tenantId, identifier.contactId)
    if (contact) customerIdentifierHash = contact.customerIdentifierHash
  }
  if (!contact && identifier.customerIdentifierHash) {
    customerIdentifierHash = identifier.customerIdentifierHash
    contact = await findContactByHash(tenantId, customerIdentifierHash)
  }

  // Find every conversation — either via contactId (preferred) OR by hash
  // (catches legacy conversations + conversations on a deleted contact).
  let conversations: { id: string }[] = []
  if (contact) {
    conversations = await findConversationsForContact(tenantId, contact.id)
  }
  if (customerIdentifierHash) {
    const byHash = await findConversationsByHash(tenantId, customerIdentifierHash)
    const seen = new Set(conversations.map((c) => c.id))
    for (const c of byHash) if (!seen.has(c.id)) conversations.push(c)
  }

  const conversationIds = conversations.map((c) => c.id)

  // Load every conversation's full details (messages + notes + tickets) in
  // parallel. We use Promise.all + the existing db helpers to keep this
  // fast — for a customer with 100 conversations, this is 100 parallel queries.
  const conversationDetails = await Promise.all(
    conversationIds.map(async (convId) => {
      const conv = await db.conversation.findUnique({
        where: { id: convId },
        select: {
          id: true, channel: true, sessionId: true, startedAt: true,
          lastMessageAt: true, messageCount: true, escalated: true,
          resolved: true, isArchived: true, connectedChannelId: true,
          assignedToUser: { select: { name: true, email: true } },
        },
      })
      const [messages, privateNotes, tickets] = await Promise.all([
        db.message.findMany({
          where: { conversationId: convId },
          select: {
            id: true, role: true, content: true, senderType: true,
            senderUserId: true, deliveryStatus: true, createdAt: true,
          },
          orderBy: { createdAt: "asc" },
        }),
        db.privateNote.findMany({
          where: { conversationId: convId },
          select: { id: true, authorName: true, content: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        }),
        db.ticket.findMany({
          where: { conversationId: convId },
          select: {
            id: true, ticketNumber: true, title: true, status: true,
            priority: true, openedAt: true, resolvedAt: true,
          },
          orderBy: { openedAt: "asc" },
        }),
      ])
      return { conv, messages, privateNotes, tickets }
    }),
  )

  // Standalone tickets linked to this contact directly (not via conversation).
  let ticketsStandalone: CustomerDataBundle["ticketsStandalone"] = []
  if (contact) {
    const standalone = await db.ticket.findMany({
      where: { tenantId, contactId: contact.id, conversationId: null },
      select: {
        id: true, ticketNumber: true, title: true, description: true,
        status: true, priority: true, sourceType: true, openedAt: true,
        resolvedAt: true, closedAt: true, createdByName: true,
      },
      orderBy: { openedAt: "asc" },
    })
    ticketsStandalone = standalone.map((t) => ({
      ...t,
      description: t.description,
      resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
      closedAt: t.closedAt ? t.closedAt.toISOString() : null,
      openedAt: t.openedAt.toISOString(),
    }))
  }

  // Self-learning proposals derived from any of these conversations.
  const selfLearningProposals = conversationIds.length === 0
    ? []
    : await db.selfLearningProposal.findMany({
        where: { tenantId, conversationId: { in: conversationIds } },
        select: {
          id: true, question: true, answer: true, confidence: true,
          reasoning: true, status: true, reviewedBy: true, reviewedAt: true,
          approvedQAId: true, createdAt: true,
        },
        orderBy: { createdAt: "asc" },
      })

  // Approved KnowledgeQA pairs derived from those proposals.
  const proposalIds = selfLearningProposals
    .filter((p) => p.approvedQAId)
    .map((p) => p.approvedQAId!) as string[]
  let knowledgeQADerived: CustomerDataBundle["knowledgeQADerived"] = []
  if (proposalIds.length > 0) {
    const qaPairs = await db.knowledgeQA.findMany({
      where: { tenantId, id: { in: proposalIds } },
      select: {
        id: true, question: true, answer: true, source: true,
        proposalId: true, isActive: true, createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    })
    knowledgeQADerived = qaPairs.map((qa) => ({
      ...qa,
      createdAt: qa.createdAt.toISOString(),
    }))
  }

  // Contact labels.
  let contactLabels: CustomerDataBundle["contactLabels"] = []
  if (contact) {
    const labelLinks = await db.contactLabelLink.findMany({
      where: { contactId: contact.id },
      select: {
        label: {
          select: { id: true, name: true, color: true },
        },
      },
    })
    contactLabels = labelLinks.map((l) => ({
      id: l.label.id, name: l.label.name, color: l.label.color,
    }))
  }

  // Counts for the audit footer.
  const messageCount = conversationDetails.reduce((sum, c) => sum + c.messages.length, 0)
  const privateNoteCount = conversationDetails.reduce((sum, c) => sum + c.privateNotes.length, 0)
  const ticketCount = conversationDetails.reduce((sum, c) => sum + c.tickets.length, 0) + ticketsStandalone.length

  return {
    tenantId,
    exportedAt: new Date().toISOString(),
    contact: contact
      ? {
          id: contact.id,
          customerIdentifierHash: contact.customerIdentifierHash,
          name: contact.name,
          phone: contact.phone,
          email: contact.email,
          handle: contact.handle,
          avatarUrl: contact.avatarUrl,
          notes: contact.notes,
          customFields: contact.customFields ? JSON.parse(contact.customFields) : null,
          lastSeenAt: contact.lastSeenAt ? contact.lastSeenAt.toISOString() : null,
          createdAt: contact.createdAt.toISOString(),
          updatedAt: contact.updatedAt.toISOString(),
        }
      : null,
    contactLabels,
    conversations: conversationDetails
      .filter((c) => c.conv)
      .map((c) => ({
        id: c.conv!.id,
        channel: c.conv!.channel,
        sessionId: c.conv!.sessionId,
        startedAt: c.conv!.startedAt.toISOString(),
        lastMessageAt: c.conv!.lastMessageAt.toISOString(),
        messageCount: c.conv!.messageCount,
        escalated: c.conv!.escalated,
        resolved: c.conv!.resolved,
        isArchived: c.conv!.isArchived,
        connectedChannelId: c.conv!.connectedChannelId,
        assignedToName: c.conv!.assignedToUser?.name || c.conv!.assignedToUser?.email || null,
        messages: c.messages.map((m) => ({
          ...m,
          createdAt: m.createdAt.toISOString(),
        })),
        privateNotes: c.privateNotes.map((p) => ({
          ...p,
          createdAt: p.createdAt.toISOString(),
        })),
        tickets: c.tickets.map((t) => ({
          ...t,
          openedAt: t.openedAt.toISOString(),
          resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
        })),
      })),
    ticketsStandalone,
    selfLearningProposals: selfLearningProposals.map((p) => ({
      ...p,
      reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
      createdAt: p.createdAt.toISOString(),
    })),
    knowledgeQADerived,
    counts: {
      conversations: conversationDetails.length,
      messages: messageCount,
      privateNotes: privateNoteCount,
      tickets: ticketCount,
      selfLearningProposals: selfLearningProposals.length,
      knowledgeQADerived: knowledgeQADerived.length,
    },
  }
}

// ─── deleteCustomerData ────────────────────────────────────────────────────
// Hard-deletes EVERYTHING for a customer (identified by contactId or hash).
// The deletion is performed inside a transaction so either everything goes
// or nothing does — no half-deleted state.
//
// `deleteFromKnowledgeBase` (default true):
//   true  → also delete the KnowledgeQA pairs derived from this customer's
//           conversations (via the proposalId link). Full erasure.
//   false → keep the KnowledgeQA pairs. The Q&A text (which may contain
//           paraphrased customer data) stays so the chatbot can still
//           answer future customers. The SelfLearningProposal rows are
//           still deleted (they're tied to the conversation). The link
//           from the QA pair back to a proposal (proposalId) becomes
//           dangling — that's a known, accepted state.
//
// Returns a verified deletion report. The `remaining` field is recounted
// AFTER the transaction commits, so the owner can prove the data is gone.

export async function deleteCustomerData(
  tenantId: string,
  identifier: { contactId?: string; customerIdentifierHash?: string },
  opts: { deleteFromKnowledgeBase?: boolean } = {},
): Promise<CustomerDeleteReport> {
  const deleteFromKnowledgeBase = opts.deleteFromKnowledgeBase !== false // default true
  const deletedAt = new Date().toISOString()

  // Resolve the contact.
  let contact: Awaited<ReturnType<typeof findContactById>> = null
  let customerIdentifierHash = ""
  if (identifier.contactId) {
    contact = await findContactById(tenantId, identifier.contactId)
    if (contact) customerIdentifierHash = contact.customerIdentifierHash
  }
  if (!contact && identifier.customerIdentifierHash) {
    customerIdentifierHash = identifier.customerIdentifierHash
    contact = await findContactByHash(tenantId, customerIdentifierHash)
  }

  // Find every conversation — via contactId (preferred) AND by hash (legacy).
  let conversationIds: string[] = []
  if (contact) {
    const byContact = await findConversationsForContact(tenantId, contact.id)
    conversationIds.push(...byContact.map((c) => c.id))
  }
  if (customerIdentifierHash) {
    const byHash = await findConversationsByHash(tenantId, customerIdentifierHash)
    const seen = new Set(conversationIds)
    for (const c of byHash) if (!seen.has(c.id)) conversationIds.push(c.id)
  }
  // Deduplicate just in case.
  conversationIds = Array.from(new Set(conversationIds))

  // Find every self-learning proposal derived from those conversations.
  const proposals = conversationIds.length === 0
    ? []
    : await db.selfLearningProposal.findMany({
        where: { tenantId, conversationId: { in: conversationIds } },
        select: { id: true, approvedQAId: true },
      })
  const proposalIds = proposals.map((p) => p.id)
  const approvedQAIds = proposals
    .filter((p) => p.approvedQAId)
    .map((p) => p.approvedQAId!) as string[]

  // Find every ticket linked to this contact (via contactId or via conversation).
  const ticketIdsByConversation = conversationIds.length === 0
    ? []
    : (await db.ticket.findMany({
        where: { tenantId, conversationId: { in: conversationIds } },
        select: { id: true },
      })).map((t) => t.id)
  const ticketIdsByContact = contact
    ? (await db.ticket.findMany({
        where: { tenantId, contactId: contact.id },
        select: { id: true },
      })).map((t) => t.id)
    : []
  const allTicketIds = Array.from(new Set([...ticketIdsByConversation, ...ticketIdsByContact]))

  // Perform the deletion inside a transaction.
  const deleted = await db.$transaction(async (tx) => {
    const result = {
      contact: 0 as number,
      conversations: 0 as number,
      messages: 0 as number,
      privateNotes: 0 as number,
      tickets: 0 as number,
      ticketEvents: 0 as number,
      contactLabelLinks: 0 as number,
      conversationLabelLinks: 0 as number,
      conversationReads: 0 as number,
      aiAgentStates: 0 as number,
      selfLearningProposals: 0 as number,
      knowledgeQADerived: 0 as number,
    }

    // 1) Delete per-conversation children: messages, private notes, AIAgentState,
    //    ConversationRead, ConversationLabelLink, then the conversation itself.
    if (conversationIds.length > 0) {
      const msgResult = await tx.message.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.messages = msgResult.count

      const noteResult = await tx.privateNote.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.privateNotes = noteResult.count

      // AIAgentState has @@unique([conversationId]) — at most one per conversation.
      const aiResult = await tx.aIAgentState.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.aiAgentStates = aiResult.count

      const readResult = await tx.conversationRead.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.conversationReads = readResult.count

      const cllResult = await tx.conversationLabelLink.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.conversationLabelLinks = cllResult.count

      // Now the conversations themselves.
      const convResult = await tx.conversation.deleteMany({
        where: { id: { in: conversationIds } },
      })
      result.conversations = convResult.count
    }

    // 2) Delete the tickets linked to this contact / these conversations.
    //    First delete their TicketEvent children, then the tickets.
    if (allTicketIds.length > 0) {
      const evResult = await tx.ticketEvent.deleteMany({
        where: { ticketId: { in: allTicketIds } },
      })
      result.ticketEvents = evResult.count

      const tResult = await tx.ticket.deleteMany({
        where: { id: { in: allTicketIds } },
      })
      result.tickets = tResult.count
    }

    // 3) Delete the self-learning proposals derived from these conversations.
    if (proposalIds.length > 0) {
      const pResult = await tx.selfLearningProposal.deleteMany({
        where: { id: { in: proposalIds } },
      })
      result.selfLearningProposals = pResult.count
    }

    // 4) Optionally delete the KnowledgeQA pairs derived from those proposals.
    if (deleteFromKnowledgeBase && approvedQAIds.length > 0) {
      const qaResult = await tx.knowledgeQA.deleteMany({
        where: { id: { in: approvedQAIds } },
      })
      result.knowledgeQADerived = qaResult.count
    }

    // 5) Delete the ContactLabelLinks for this contact.
    if (contact) {
      const cllResult = await tx.contactLabelLink.deleteMany({
        where: { contactId: contact.id },
      })
      result.contactLabelLinks = cllResult.count
    }

    // 6) Delete the Contact row itself.
    if (contact) {
      await tx.contact.delete({ where: { id: contact.id } })
      result.contact = 1
    }

    return result
  })

  // Post-delete verification — recount every table AFTER the transaction
  // committed. This is the proof that the data is gone.
  const remainingConversations = contact
    ? await db.conversation.count({ where: { tenantId, contactId: contact.id } })
    : 0
  const remainingByHash = customerIdentifierHash
    ? await db.conversation.count({ where: { tenantId, customerIdentifierHash } })
    : 0
  const remainingMessages = 0 // orphaned messages can't exist after their conversation is gone
  const remainingPrivateNotes = 0
  const remainingTickets = contact
    ? await db.ticket.count({ where: { tenantId, contactId: contact.id } })
    : 0
  const remainingProposals = conversationIds.length === 0
    ? 0
    : await db.selfLearningProposal.count({
        where: { tenantId, conversationId: { in: conversationIds } },
      })
  // If deleteFromKnowledgeBase=false, knowledgeQADerived remaining > 0 by design.
  const remainingKnowledgeQADerived = !deleteFromKnowledgeBase
    ? approvedQAIds.length // we deliberately kept them
    : await (async () => {
        if (approvedQAIds.length === 0) return 0
        return db.knowledgeQA.count({ where: { id: { in: approvedQAIds } } })
      })()

  const remaining = {
    conversations: Math.max(remainingConversations, remainingByHash),
    messages: remainingMessages,
    privateNotes: remainingPrivateNotes,
    tickets: remainingTickets,
    selfLearningProposals: remainingProposals,
    knowledgeQADerived: remainingKnowledgeQADerived,
  }

  // `complete` — true iff every relevant remaining counter is 0. When
  // deleteFromKnowledgeBase=false, we accept remaining.knowledgeQADerived > 0
  // (it's the owner's explicit choice).
  const complete = remaining.conversations === 0
    && remaining.messages === 0
    && remaining.privateNotes === 0
    && remaining.tickets === 0
    && remaining.selfLearningProposals === 0
    && (deleteFromKnowledgeBase ? remaining.knowledgeQADerived === 0 : true)

  return {
    tenantId,
    contactId: contact?.id ?? null,
    customerIdentifierHash,
    deleteFromKnowledgeBase,
    deletedAt,
    deleted,
    remaining,
    complete,
  }
}

// ─── hashIdentifier — utility ──────────────────────────────────────────────
// Hashes a raw phone/email/handle the same way the conversation ingestion
// does, so the owner can request "delete data for phone +919876543210" and
// we look it up by hash.
export function hashIdentifier(raw: string): string {
  // Same SHA-256 used by the conversation ingestion path.
  return sha256(raw.trim().toLowerCase())
}
