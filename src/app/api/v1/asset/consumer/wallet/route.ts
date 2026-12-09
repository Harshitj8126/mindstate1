// Consumer wallet — get balance + transactions
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getWalletBalance, getWalletTransactions } from "@/lib/wallet-service"

export async function GET(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const sp = req.nextUrl.searchParams
  if (sp.get("action") === "transactions") {
    const result = await getWalletTransactions(consumerId, { limit: Number(sp.get("limit") || 20), offset: Number(sp.get("offset") || 0) })
    return json(result)
  }
  const balance = await getWalletBalance(consumerId)
  return json({ balancePaise: balance })
}
