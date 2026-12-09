import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getCustomerLedger, type CustomerLedgerType } from "@/lib/kirana-customer-ledger"

// ─── GET /api/v1/kirana/customer-ledger?customerId=&type=&from=&to= ──────────
// Khaata credit / payment history for a customer. Returns entries + the
// customer's currentBalance (khaataBalance).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const customerId = params.get("customerId")
  if (!customerId) {
    return errorResponse("Missing required query param 'customerId'", 400)
  }
  const type = params.get("type") as CustomerLedgerType | undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const from = fromStr ? new Date(fromStr) : undefined
  const to = toStr ? new Date(toStr) : undefined
  if (fromStr && (!from || isNaN(from.getTime()))) {
    return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr && (!to || isNaN(to.getTime()))) {
    return errorResponse("Invalid 'to' date", 422)
  }

  // Verify customer belongs to this tenant
  try {
    const result = await getCustomerLedger(ctx.tenant.id, customerId, {
      type,
      from,
      to,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer ledger", 500)
  }
}
