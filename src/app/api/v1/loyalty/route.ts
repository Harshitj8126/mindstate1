// Loyalty tier + balance + history + redeem
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerLoyaltyTier, getLoyaltyBalance, getLoyaltyHistory, redeemLoyaltyPoints } from "@/lib/loyalty-marketplace-service"
import { getAuthContext } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  const ctx = await getAuthContext(req)
  if (!consumerId && !ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const action = sp.get("action") || "tier"
  const cid = consumerId || ctx!.user.id
  const tid = ctx?.tenant.id || sp.get("tenantId") || ""

  if (action === "tier") {
    const tier = await getConsumerLoyaltyTier(cid, tid)
    return json(tier)
  }
  if (action === "balance") {
    const balance = await getLoyaltyBalance(cid, tid)
    return json(balance)
  }
  if (action === "history") {
    const result = await getLoyaltyHistory(cid, tid, { limit: Number(sp.get("limit") || 20), offset: Number(sp.get("offset") || 0) })
    return json(result)
  }
  return errorResponse("Unknown action", 400)
}

export async function POST(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  try {
    const result = await redeemLoyaltyPoints(consumerId, body.points || 0, body.orderId || "")
    return json(result)
  } catch (e: any) { return errorResponse(e.message, 400) }
}
