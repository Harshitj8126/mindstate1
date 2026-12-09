import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { deleteCustomerData, hashIdentifier, type CustomerDeleteReport } from "@/lib/customer-data-service"

export const runtime = "nodejs"
export const maxDuration = 60

// DELETE /api/v1/customers/[id]?deleteFromKnowledgeBase=true
// Owner-only. Hard-deletes EVERYTHING for a customer (Contact, every
// Conversation + Message + PrivateNote, every Ticket, every TicketEvent,
// every AIAgentState, every SelfLearningProposal derived from those
// conversations, AND optionally every KnowledgeQA pair derived from those
// proposals when deleteFromKnowledgeBase=true — which is the default).
//
// The `id` path param can be a Contact.id (cuid), a customerIdentifierHash
// (SHA-256), OR a raw phone number / email / handle (which we hash on the
// fly via hashIdentifier). The third form is the DPDP "delete data for
// phone +919876543210" path.
//
// Returns a verified deletion report with post-delete recounts proving
// every relevant table is now empty for this customer.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can delete customer data", 403)
  }
  const { id } = await params
  const url = new URL(req.url)
  const deleteFromKnowledgeBase = url.searchParams.get("deleteFromKnowledgeBase") !== "false" // default true

  // Resolve the identifier — contactId (cuid), hash (64 hex), or raw (we hash it).
  let identifier: { contactId?: string; customerIdentifierHash?: string }
  if (id.startsWith("c") && id.length > 20) {
    identifier = { contactId: id }
  } else if (id.match(/^[a-f0-9]{64}$/i)) {
    identifier = { customerIdentifierHash: id }
  } else {
    // Raw phone / email / handle — hash it.
    identifier = { customerIdentifierHash: hashIdentifier(id) }
  }

  let report: CustomerDeleteReport
  try {
    report = await deleteCustomerData(ctx.tenant.id, identifier, { deleteFromKnowledgeBase })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to delete customer data", 400)
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "customer_data_deleted",
    properties: {
      contactId: report.contactId,
      customerIdentifierHash: report.customerIdentifierHash,
      deleteFromKnowledgeBase: report.deleteFromKnowledgeBase,
      deleted: report.deleted,
      remaining: report.remaining,
      complete: report.complete,
    },
  }).catch(() => {})

  // Return 200 even when nothing was found to delete (idempotent) — the
  // report shows 0 deleted + complete=true. Return 404 only when the
  // customer couldn't be located at all (no contact AND no conversations).
  if (!report.contactId && report.deleted.conversations === 0 && report.deleted.tickets === 0) {
    return errorResponse("Customer not found — nothing to delete", 404)
  }

  return json(report)
}
