// Consumer available offers for cart
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getApplicablePromotionsForCart } from "@/lib/promo-service"
export async function GET(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const cartId = req.nextUrl.searchParams.get("cartId")
  if (!cartId) return errorResponse("cartId required", 400)
  const offers = await getApplicablePromotionsForCart(cartId)
  return json({ offers })
}
