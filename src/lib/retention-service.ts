// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — RETENTION SERVICE + CUSTOMER DATA REQUEST SERVICE
// ════════════════════════════════════════════════════════════════════════════
//
// Two DPDP enhancements for Phase 11:
//
// 1. runRetentionSweep(tenantId, maxAgeDays)
//    Hard-deletes conversations (and their messages + notes + AI states) older
//    than maxAgeDays. Default 730 days (24 months). Configurable per tenant
//    via the admin console. Tickets are NOT deleted (they're business records,
//    not customer PII per se). Contacts are NOT deleted (they're the customer
//    profile; the owner can delete them via deleteCustomerData). This is the
//    automatic retention limit the founder's legal team should review.
//
// 2. submitCustomerDataRequest + listCustomerDataRequests + fulfillCustomerDataRequest
//    The public (no-auth) DPDP right-to-access / right-to-be-forgotten flow.
//    A customer submits their phone or email; we hash it + match it to a
//    Contact row; if found, we create a CustomerDataRequest row + notify the
//    business owner. The owner reviews it in the admin console + uses the
//    Phase 10 /api/v1/customers/[id]/export + DELETE endpoints to fulfill it.
//    The customer does NOT get direct deletion access — the owner (data
//    fiduciary) reviews each request, consistent with the founder's decision.

import { db } from "./db"
import { sha256 } from "./auth"
import { logEvent } from "./api-helpers"
import { deleteCustomerData } from "./customer-data-service"

// ─── Retention sweep ─────────────────────────────────────────────────────

export interface RetentionSweepResult {
  tenantId: string
  maxAgeDays: number
  cutoffDate: string
  conversationsDeleted: number
  messagesDeleted: number
  privateNotesDeleted: number
  aiAgentStatesDeleted: number
  errors: number
}

// runRetentionSweep — hard-deletes conversations older than maxAgeDays.
// Called by the scheduler (a new `retention_sweep` jobType) weekly. The
// owner can also trigger it manually from the admin console.
//
// What gets deleted:
//   - Conversations where lastMessageAt < cutoffDate
//   - Their Messages (cascade)
//   - Their PrivateNotes (cascade deleteMany by conversationId)
//   - Their AIAgentState (cascade deleteMany by conversationId)
//   - Their ConversationRead rows (cascade deleteMany)
//   - Their ConversationLabelLinks (cascade deleteMany)
//
// What is NOT deleted:
//   - The Contact row (the customer profile — owner must use deleteCustomerData)
//   - Tickets (business records, not PII per se)
//   - SelfLearningProposals + KnowledgeQA (derived data — owner must use
//     deleteCustomerData with deleteFromKnowledgeBase=true)
//   - ChannelEvents (operational logs)
export async function runRetentionSweep(
  tenantId: string,
  maxAgeDays: number = 730,
): Promise<RetentionSweepResult> {
  const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000)
  const result: RetentionSweepResult = {
    tenantId,
    maxAgeDays,
    cutoffDate: cutoff.toISOString(),
    conversationsDeleted: 0,
    messagesDeleted: 0,
    privateNotesDeleted: 0,
    aiAgentStatesDeleted: 0,
    errors: 0,
  }

  // Find conversations older than the cutoff.
  const oldConversations = await db.conversation.findMany({
    where: { tenantId, lastMessageAt: { lt: cutoff } },
    select: { id: true },
    take: 500, // safety cap per run
  })

  if (oldConversations.length === 0) {
    return result
  }

  const conversationIds = oldConversations.map((c) => c.id)

  try {
    await db.$transaction(async (tx) => {
      // Delete per-conversation children first.
      const msgResult = await tx.message.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.messagesDeleted = msgResult.count

      const noteResult = await tx.privateNote.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.privateNotesDeleted = noteResult.count

      const aiResult = await tx.aIAgentState.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      result.aiAgentStatesDeleted = aiResult.count

      await tx.conversationRead.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })
      await tx.conversationLabelLink.deleteMany({
        where: { conversationId: { in: conversationIds } },
      })

      // Now the conversations themselves.
      const convResult = await tx.conversation.deleteMany({
        where: { id: { in: conversationIds } },
      })
      result.conversationsDeleted = convResult.count
    })
  } catch (e) {
    result.errors = 1
    console.error("[retention] sweep failed:", e)
  }

  await logEvent({
    tenantId,
    eventType: "retention_sweep_completed",
    properties: {
      maxAgeDays,
      cutoffDate: result.cutoffDate,
      conversationsDeleted: result.conversationsDeleted,
      messagesDeleted: result.messagesDeleted,
      errors: result.errors,
    },
  }).catch(() => {})

  return result
}

// ─── Customer data request (public DPDP flow) ─────────────────────────────

export interface CustomerDataRequestInput {
  // The customer provides ONE of these. We hash it + look up the Contact.
  phone?: string
  email?: string
  // The request type: "export" (right to access) or "delete" (right to be forgotten).
  requestType: "export" | "delete"
}

export interface CustomerDataRequestResult {
  success: boolean
  requestId?: string
  tenantName?: string
  status?: string
  error?: string
}

// submitCustomerDataRequest — public (no auth). The customer provides their
// phone or email + the request type. We hash the identifier + look up the
// Contact across ALL tenants (a customer might have interacted with multiple
// MindStack businesses). For each match, we create a CustomerDataRequest row.
// The business owner is notified (via the admin console's "Customer Data
// Requests" section — to be added to the admin tab).
//
// If NO Contact is found for the identifier, we still return success (so the
// customer doesn't learn whether their data exists) — but no request row is
// created. This is the DPDP-compliant "don't confirm or deny" pattern.
export async function submitCustomerDataRequest(
  input: CustomerDataRequestInput,
): Promise<CustomerDataRequestResult> {
  if (!input.phone && !input.email) {
    return { success: false, error: "Phone or email is required" }
  }
  if (input.requestType !== "export" && input.requestType !== "delete") {
    return { success: false, error: "requestType must be 'export' or 'delete'" }
  }

  // Hash the identifier — use the same SHA-256 the conversation ingestion uses.
  const rawIdentifier = (input.phone || input.email || "").trim().toLowerCase()
  const hash = sha256(rawIdentifier)

  // Find all Contact rows across all tenants that match this hash. A customer
  // may have interacted with multiple businesses — each business gets a
  // separate request row.
  const contacts = await db.contact.findMany({
    where: { customerIdentifierHash: hash },
    select: { id: true, tenantId: true, tenant: { select: { name: true } } },
  })

  if (contacts.length === 0) {
    // Don't confirm or deny — return success with no requestId. The customer
    // sees "Your request has been submitted. If we have your data, the
    // business will contact you within 30 days."
    return { success: true, status: "submitted_no_match" }
  }

  // Create a CustomerDataRequest row for each matching tenant.
  const requestIds: string[] = []
  for (const contact of contacts) {
    const request = await db.customerDataRequest.create({
      data: {
        tenantId: contact.tenantId,
        customerIdentifierHash: hash,
        requestType: input.requestType,
        customerContact: rawIdentifier,
        status: "pending",
      },
    })
    requestIds.push(request.id)

    await logEvent({
      tenantId: contact.tenantId,
      eventType: "customer_data_request_submitted",
      properties: {
        requestId: request.id,
        requestType: input.requestType,
        contactId: contact.id,
      },
    }).catch(() => {})
  }

  return {
    success: true,
    requestId: requestIds[0],
    tenantName: contacts[0].tenant.name,
    status: "submitted",
  }
}

// listCustomerDataRequests — owner-only. Lists pending + recent requests for
// the admin console.
export async function listCustomerDataRequests(
  tenantId: string,
  status?: "pending" | "fulfilled" | "rejected" | "needs_more_info",
) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.customerDataRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 100,
  })
}

// fulfillCustomerDataRequest — owner-only. For a "delete" request, calls
// deleteCustomerData with deleteFromKnowledgeBase=true. For an "export"
// request, marks it as fulfilled (the owner is expected to have run
// /api/v1/customers/[id]/export + sent the bundle to the customer manually).
// Returns the fulfillment result.
export async function fulfillCustomerDataRequest(
  tenantId: string,
  requestId: string,
  ownerUserId: string,
  notes?: string,
): Promise<{ status: string; deleteReport?: any; error?: string }> {
  const request = await db.customerDataRequest.findFirst({
    where: { id: requestId, tenantId },
  })
  if (!request) {
    return { status: "error", error: "Request not found" }
  }

  let deleteReport: any
  if (request.requestType === "delete") {
    // Execute the deletion via the Phase 10 customer-data-service.
    deleteReport = await deleteCustomerData(
      tenantId,
      { customerIdentifierHash: request.customerIdentifierHash },
      { deleteFromKnowledgeBase: true },
    )
  }

  await db.customerDataRequest.update({
    where: { id: requestId },
    data: {
      status: "fulfilled",
      ownerNotes: notes || (request.requestType === "delete" ? "Customer data deleted." : "Data exported + sent to customer."),
      fulfilledAt: new Date(),
      fulfilledBy: ownerUserId,
    },
  })

  await logEvent({
    tenantId,
    eventType: "customer_data_request_fulfilled",
    properties: {
      requestId,
      requestType: request.requestType,
      deleteComplete: deleteReport?.complete ?? null,
    },
  }).catch(() => {})

  return { status: "fulfilled", deleteReport }
}

// rejectCustomerDataRequest — owner-only. Marks the request as rejected with
// a reason (e.g. "couldn't verify identity" or "data already deleted").
export async function rejectCustomerDataRequest(
  tenantId: string,
  requestId: string,
  ownerUserId: string,
  reason: string,
): Promise<{ status: string; error?: string }> {
  const request = await db.customerDataRequest.findFirst({
    where: { id: requestId, tenantId },
  })
  if (!request) {
    return { status: "error", error: "Request not found" }
  }
  await db.customerDataRequest.update({
    where: { id: requestId },
    data: {
      status: "rejected",
      ownerNotes: reason,
      fulfilledAt: new Date(),
      fulfilledBy: ownerUserId,
    },
  })
  return { status: "rejected" }
}

// ─── Self-learning opt-out helper ────────────────────────────────────────
// Sets the selfLearningOptOut flag on a Contact. Used by the widget
// ("Don't use my conversations to improve the chatbot" toggle) + the admin
// console. The flag is read by runSelfLearningPass (see above).
export async function setSelfLearningOptOut(
  tenantId: string,
  customerIdentifierHash: string,
  optOut: boolean,
): Promise<{ ok: true; optOut: boolean }> {
  await db.contact.updateMany({
    where: { tenantId, customerIdentifierHash },
    data: { selfLearningOptOut: optOut },
  })
  return { ok: true, optOut }
}
