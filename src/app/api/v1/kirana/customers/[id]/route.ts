import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { deleteCustomer } from "@/lib/kirana-customer-ledger"

// ─── DELETE /api/v1/kirana/customers/[id] ────────────────────────────────────
// Delete a customer — with TWO safety guards to prevent data loss:
//
//   1. Customer.khaataBalance MUST be 0 (|balance| ≤ 0.001). Non-zero means
//      the customer owes money (or we owe them). Hard delete would lose the
//      open credit balance. Returns 400 with
//      "Cannot delete customer with outstanding dues of ₹X".
//
//   2. No unpaid or partial OrderEvents may exist for this customer
//      (status not cancelled). Outstanding invoices need to remain queryable
//      for GST audit trail. Returns 400 with
//      "Cannot delete customer with N unpaid invoice(s)".
//
// If both guards pass → hard delete. OrderEvent.customerId becomes null via
// Prisma's `onDelete: SetNull` policy — preserving the invoices themselves,
// just with no customer link.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const result = await deleteCustomer(ctx.tenant.id, id)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_customer_deleted",
        customerId: result.customerId,
        customerName: result.customerName,
        customerPhone: result.customerPhone,
      },
    }).catch(() => {})
    return json({ ...result, deleted: true })
  } catch (err: any) {
    const msg = err?.message || "Failed to delete customer"
    // The lib throws user-facing validation errors (outstanding dues / unpaid
    // invoices) — these are 400 Bad Request, not 404 or 500.
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/outstanding dues|unpaid invoice/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
