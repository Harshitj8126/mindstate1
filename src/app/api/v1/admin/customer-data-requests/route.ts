import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listCustomerDataRequests, fulfillCustomerDataRequest, rejectCustomerDataRequest } from "@/lib/retention-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/admin/customer-data-requests?status=pending
// Owner-only. Lists DPDP customer data requests (right to access / right to
// be forgotten) submitted via the public /api/v1/customer/data-request form.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can view customer data requests", 403)
  }
  const url = new URL(req.url)
  const status = url.searchParams.get("status") as "pending" | "fulfilled" | "rejected" | "needs_more_info" | null
  const requests = await listCustomerDataRequests(ctx.tenant.id, status || undefined)
  return json({
    requests: requests.map((r) => ({
      id: r.id,
      requestType: r.requestType,
      customerContact: r.customerContact,
      customerIdentifierHash: r.customerIdentifierHash,
      status: r.status,
      ownerNotes: r.ownerNotes,
      createdAt: r.createdAt.toISOString(),
      fulfilledAt: r.fulfilledAt?.toISOString() ?? null,
    })),
  })
}
