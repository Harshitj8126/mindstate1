import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { exportCustomerData, type CustomerDataBundle } from "@/lib/customer-data-service"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/customers/[id]/export
// Owner-only. Returns the full DPDP data bundle for a customer — every
// Conversation (with full Message transcript), every PrivateNote, every
// Ticket, every SelfLearningProposal derived from those conversations, AND
// every approved KnowledgeQA pair derived from those proposals.
//
// The `id` path param can be either a Contact.id (cuid) or a
// customerIdentifierHash (SHA-256). We try Contact.id first, then fall back
// to hash. This is the DPDP "right to access" endpoint.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can export customer data", 403)
  }
  const { id } = await params
  // Try as contactId first, then as customerIdentifierHash.
  let bundle: CustomerDataBundle
  if (id.startsWith("c") && id.length > 20) {
    // Looks like a cuid — try contactId first.
    bundle = await exportCustomerData(ctx.tenant.id, { contactId: id })
    // If contact is null, try as hash.
    if (!bundle.contact && !id.match(/^[a-f0-9]{64}$/i)) {
      return errorResponse("Customer not found", 404)
    }
  } else if (id.match(/^[a-f0-9]{64}$/i)) {
    // Looks like a SHA-256 hash.
    bundle = await exportCustomerData(ctx.tenant.id, { customerIdentifierHash: id })
  } else {
    // Fallback — try both.
    bundle = await exportCustomerData(ctx.tenant.id, { contactId: id })
    if (!bundle.contact) {
      bundle = await exportCustomerData(ctx.tenant.id, { customerIdentifierHash: id })
    }
  }
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "customer_data_exported",
    properties: {
      contactId: bundle.contact?.id ?? null,
      customerIdentifierHash: bundle.contact?.customerIdentifierHash ?? id,
      counts: bundle.counts,
    },
  }).catch(() => {})
  return json(bundle)
}
