import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTrialBalance } from "@/lib/kirana-accounting"

// ─── GET /api/v1/kirana/accounting/trial-balance?asOf= ───────────────────────
// Returns every active account with its debit/credit balance as of the given
// date (default: now). totalDebit should equal totalCredit — `isBalanced`
// flags any drift (would indicate a corrupted ledger).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const asOfStr = req.nextUrl.searchParams.get("asOf")
  let asOf = new Date()
  if (asOfStr) {
    const d = new Date(asOfStr)
    if (isNaN(d.getTime())) return errorResponse("Invalid 'asOf' date", 422)
    asOf = d
  }

  try {
    const result = await getTrialBalance(ctx.tenant.id, asOf)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute trial balance", 500)
  }
}
