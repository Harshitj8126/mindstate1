import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getCashbankTransactions, type CashbankTxType } from "@/lib/kirana-bank"

// ─── GET /api/v1/kirana/cashbank-transactions?from=&to=&type=&fromAccountId=&toAccountId=&limit=&offset= ──
// List cash/bank ledger entries for the tenant. Every money movement — expense
// paid by cash or bank, supplier bill payment, customer receipt, owner capital
// injection, fund transfer between accounts — is recorded as a row here.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const type = (params.get("type") as CashbankTxType | null) || undefined
  const fromAccountId = params.get("fromAccountId") || undefined
  const toAccountId = params.get("toAccountId") || undefined
  const limit = Math.min(1000, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  let from: Date | undefined
  let to: Date | undefined
  if (fromStr) {
    from = new Date(fromStr)
    if (isNaN(from.getTime())) return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr) {
    to = new Date(toStr)
    if (isNaN(to.getTime())) return errorResponse("Invalid 'to' date", 422)
  }

  try {
    const result = await getCashbankTransactions(ctx.tenant.id, {
      from,
      to,
      type,
      fromAccountId,
      toAccountId,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch cashbank transactions", 500)
  }
}
