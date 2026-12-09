import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getCashBalance, getBankAccounts } from "@/lib/kirana-bank"

// ─── GET /api/v1/kirana/cash-balance ─────────────────────────────────────────
// Returns the tenant's overall liquidity position:
//   - cashBalance:      net cash position derived from the CashbankTransaction
//                       ledger (cash IN minus cash OUT, where cash OUT is
//                       identified by the [CASH] sentinel in description).
//   - bankBalance:      sum of currentBalance across all ACTIVE BankAccount
//                       rows (excludes deactivated accounts).
//   - totalLiquidity:   cashBalance + bankBalance (the merchant's spendable
//                       cash-on-hand across cash drawer + bank accounts).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const [cashBalance, accounts] = await Promise.all([
      getCashBalance(ctx.tenant.id),
      getBankAccounts(ctx.tenant.id, false),
    ])
    const bankBalance = accounts.reduce(
      (sum, acc) => Math.round((sum + acc.currentBalance) * 100) / 100,
      0
    )
    const totalLiquidity = Math.round((cashBalance + bankBalance) * 100) / 100
    return json({ cashBalance, bankBalance, totalLiquidity })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute cash balance", 500)
  }
}
