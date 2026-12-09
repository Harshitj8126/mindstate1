// GET /api/v1/asset/promotion/wallet
//
// Returns the business's wallet balance + recent transactions.
//
// Response: { wallet: { balancePaise, balanceInr }, txns: [{ id, type, amountPaise, promotionId?, createdAt }] }
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOrCreateWallet, listWalletTxns } from "@/lib/asset-promotion-wallet"
import { formatPaiseAsInr } from "@/lib/asset-promotion-pricing"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const wallet = await getOrCreateWallet(ctx.tenant.id)
    const txns = await listWalletTxns(ctx.tenant.id, 20)
    return json({
      wallet: {
        balancePaise: wallet.balancePaise,
        balanceInr: formatPaiseAsInr(wallet.balancePaise),
      },
      txns: txns.map((t) => ({
        id: t.id,
        type: t.type,
        amountPaise: t.amountPaise,
        amountInr: formatPaiseAsInr(Math.abs(t.amountPaise)) + (t.amountPaise < 0 ? " (debit)" : " (credit)"),
        promotionId: t.promotionId,
        razorpayOrderId: t.razorpayOrderId,
        createdAt: t.createdAt,
      })),
    })
  } catch (err: any) {
    console.error("[asset/promotion/wallet] failed:", err?.message || err)
    return errorResponse("Failed to fetch wallet", 500)
  }
}
