// Consumer delivery quote — Porter getQuote integration
//
// GET /api/v1/asset/consumer/cart/quote
//   Body: { deliveryMode: "porter_delivery"|"click_collect"|"self_delivery",
//           deliveryAddress?: { lat, lng, ... } }
//
// For porter_delivery we ask Porter's getQuote API for a real fare + ETA
// based on the storefront (pickup) + delivery address (drop). If Porter is
// unavailable (no API key, network error, missing lat/lng) we fall back to
// a flat default. click_collect is always free + 0 ETA. self_delivery uses
// the default flat charge.
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

const DEFAULT_DELIVERY_CHARGE = 30 // INR — flat fallback when Porter is unavailable
const DEFAULT_DELIVERY_ETA_MIN = 30 // minutes — flat fallback

export async function POST(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  // Get consumer's cart
  const cart = await db.cart.findFirst({
    where: { consumerId, status: "draft" },
    select: {
      id: true,
      tenantId: true,
      deliveryMode: true,
      deliveryAddressJson: true,
      deliveryCharge: true,
      deliveryEtaMin: true,
    },
  })
  if (!cart) return errorResponse("No active cart", 400)

  // Default values — overridden by Porter below if available
  let deliveryCharge = body.deliveryMode === "click_collect" ? 0 : DEFAULT_DELIVERY_CHARGE
  let deliveryEtaMin = body.deliveryMode === "click_collect" ? 0 : DEFAULT_DELIVERY_ETA_MIN

  // Try Porter getQuote, fall back to default if unavailable
  if (body.deliveryMode === "porter_delivery") {
    try {
      const { getQuote } = await import("@/lib/porter-service")
      const storefront = cart.tenantId
        ? await db.assetStorefront.findUnique({ where: { tenantId: cart.tenantId } })
        : null
      if (
        storefront?.latitude &&
        storefront?.longitude &&
        body.deliveryAddress?.latitude &&
        body.deliveryAddress?.longitude
      ) {
        const quotes = await getQuote({
          pickup: { lat: storefront.latitude, lng: storefront.longitude },
          drop: { lat: body.deliveryAddress.latitude, lng: body.deliveryAddress.longitude },
        })
        if (quotes.length > 0) {
          // Porter returns estimatedPrice (INR rupees, not paise) + estimatedTime
          // (minutes). Use the first quote (the cheapest vehicle tier).
          deliveryCharge = quotes[0].estimatedPrice
          deliveryEtaMin = quotes[0].estimatedTime
        }
      }
    } catch (e) {
      console.warn("[quote] Porter getQuote failed, using default:", e)
    }
  }

  // Update cart with delivery info
  await db.cart.update({
    where: { id: cart.id },
    data: {
      deliveryMode: body.deliveryMode,
      deliveryAddressJson: body.deliveryAddress ? JSON.stringify(body.deliveryAddress) : undefined,
      deliveryCharge,
      deliveryEtaMin,
    },
  })

  return json({ deliveryCharge, deliveryEtaMin })
}
