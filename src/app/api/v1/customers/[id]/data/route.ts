import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { exportCustomerData, type CustomerDataBundle } from "@/lib/customer-data-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/customers/[id]/data
// Owner-only. Returns the SAME bundle as /export, but this endpoint is meant
// for the "preview what would be deleted" UI flow BEFORE the owner confirms
// deletion. The shape is identical — we keep them as separate routes so the
// audit log can distinguish "owner looked at the data" (data) from "owner
// exported the data" (export, which is the formal DPDP access request).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can preview customer data", 403)
  }
  const { id } = await params
  let bundle: CustomerDataBundle
  if (id.startsWith("c") && id.length > 20) {
    bundle = await exportCustomerData(ctx.tenant.id, { contactId: id })
    if (!bundle.contact && !id.match(/^[a-f0-9]{64}$/i)) {
      return errorResponse("Customer not found", 404)
    }
  } else if (id.match(/^[a-f0-9]{64}$/i)) {
    bundle = await exportCustomerData(ctx.tenant.id, { customerIdentifierHash: id })
  } else {
    bundle = await exportCustomerData(ctx.tenant.id, { contactId: id })
    if (!bundle.contact) {
      bundle = await exportCustomerData(ctx.tenant.id, { customerIdentifierHash: id })
    }
  }
  return json(bundle)
}
