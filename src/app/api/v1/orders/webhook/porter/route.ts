// Porter webhook handler
import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyWebhookSignature } from "@/lib/payment-service"
import { markDelivered } from "@/lib/proof-of-delivery-service"
import { handleRto } from "@/lib/rto-service"

// ─── Phase 5 — live tracking broadcast helper ────────────────────────────────
// The Porter webhook runs in the Next.js process. Socket.io lives in a separate
// mini-service on port 3004 (mini-services/delivery-realtime). To emit a
// socket.io event to connected dashboards from this webhook, we POST a small
// payload to the mini-service's /broadcast HTTP endpoint which then calls
// io.to(room).emit(event, payload) on our behalf.
//
// The mini-service URL is configured via DELIVERY_REALTIME_URL (default
// http://127.0.0.1:3004). When the mini-service is down (e.g. local dev), we
// fall back to a console.log stub with the event name + payload so Phase 5 can
// pick up the wiring later.
const DELIVERY_REALTIME_URL =
  process.env.DELIVERY_REALTIME_URL || "http://127.0.0.1:3004"

async function emitDeliveryEvent(
  room: string,
  event: string,
  payload: any,
): Promise<void> {
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 1500)
    const res = await fetch(`${DELIVERY_REALTIME_URL}/broadcast`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ room, event, payload }),
      signal: controller.signal,
    })
    clearTimeout(timeout)
    if (!res.ok) {
      console.warn(
        `[porter-webhook] /broadcast returned ${res.status}; event=${event} room=${room} payload=${JSON.stringify(payload)}`,
      )
    }
  } catch (e: any) {
    // Mini-service down, network error, or 1.5s timeout — fall back to a stub
    // console.log with the event name + payload. Phase 5 can wire the real
    // socket.io integration; the stub preserves the audit trail.
    console.warn(
      `[porter-webhook] Socket.io emit failed: event=${event} room=${room} payload=${JSON.stringify(payload)} err=${e?.message || e}`,
    )
  }
}

export async function POST(req: NextRequest) {
  const body = await req.text()
  const signature = req.headers.get("x-porter-signature") || ""
  const webhookSecret = process.env.PORTER_WEBHOOK_SECRET || ""

  let event: any
  try { event = JSON.parse(body) } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }) }

  // Verify signature (skip in dev if no secret)
  if (webhookSecret) {
    if (!verifyWebhookSignature(body, signature, webhookSecret)) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 })
    }
  }

  const eventId = event.event_id || event.id || `porter_${Date.now()}`
  const eventType = event.event || "unknown"

  // Deduplicate via WebhookEvent
  try {
    await db.webhookEvent.create({ data: { webhookSource: "porter", eventId, eventType, payload: body, signature } })
  } catch {
    return NextResponse.json({ processed: false, reason: "duplicate" }) // Already processed
  }

  // Extract order ID from payload
  const porterOrderId = event.payload?.order_id || event.data?.order_id
  if (!porterOrderId) return NextResponse.json({ processed: true })

  // Find linked DeliveryOrder
  const deliveryOrder = await db.deliveryOrder.findFirst({ where: { porterOrderId } })
  if (!deliveryOrder) return NextResponse.json({ processed: true })

  const marketplaceOrderId = deliveryOrder.marketplaceOrderId
  if (!marketplaceOrderId) return NextResponse.json({ processed: true }) // Kirana order, not marketplace

  try {
    switch (eventType) {
      case "order.assigned":
        await db.deliveryOrder.update({
          where: { id: deliveryOrder.id },
          data: { riderName: event.payload?.rider_name, riderPhone: event.payload?.rider_phone, riderLat: event.payload?.lat, riderLng: event.payload?.lng, status: "assigned" },
        })
        // ─── Phase 5 — live tracking: rider assigned
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:status_changed", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          status: "assigned",
          riderName: event.payload?.rider_name || deliveryOrder.riderName,
          riderPhone: event.payload?.rider_phone || deliveryOrder.riderPhone,
        })
        break

      case "order.picked_up":
        await db.deliveryOrder.update({ where: { id: deliveryOrder.id }, data: { status: "picked_up", pickedUpAt: new Date() } })
        await db.marketplaceOrder.update({ where: { id: marketplaceOrderId }, data: { fulfillmentStatus: "picked_up", pickedUpAt: new Date() } })
        // ─── Phase 5 — live tracking: picked up
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:status_changed", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          status: "picked_up",
          riderName: deliveryOrder.riderName,
          riderPhone: deliveryOrder.riderPhone,
        })
        break

      case "order.en_route":
        await db.deliveryOrder.update({ where: { id: deliveryOrder.id }, data: { status: "en_route", enRouteAt: new Date() } })
        await db.marketplaceOrder.update({ where: { id: marketplaceOrderId }, data: { fulfillmentStatus: "in_transit" } })
        // ─── Phase 5 — live tracking: in transit
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:status_changed", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          status: "in_transit",
          riderName: deliveryOrder.riderName,
          riderPhone: deliveryOrder.riderPhone,
        })
        break

      case "order.delivered":
        await markDelivered(marketplaceOrderId, "otp", { porterOrderId })
        // ─── Phase 5 — live tracking: delivered
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:status_changed", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          status: "delivered",
          riderName: deliveryOrder.riderName,
          riderPhone: deliveryOrder.riderPhone,
        })
        break

      case "order.cancelled":
        await db.deliveryOrder.update({ where: { id: deliveryOrder.id }, data: { status: "cancelled", cancelledAt: new Date() } })
        // ─── Phase 5 — live tracking: cancelled
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:status_changed", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          status: "cancelled",
        })
        break

      case "order.rto":
        await handleRto(marketplaceOrderId)
        // ─── Phase 5 — live tracking: RTO
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:status_changed", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          status: "rto",
        })
        break

      case "order.eta_updated":
        await db.deliveryOrder.update({ where: { id: deliveryOrder.id }, data: { eta: event.payload?.eta || deliveryOrder.eta } })
        // ─── Phase 5 — live tracking: ETA update
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:rider_location", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          eta: event.payload?.eta || deliveryOrder.eta,
        })
        break

      case "order.location_updated":
        await db.deliveryOrder.update({
          where: { id: deliveryOrder.id },
          data: { riderLat: event.payload?.lat, riderLng: event.payload?.lng },
        })
        // ─── Phase 5 — live tracking: rider location update
        await emitDeliveryEvent(`order:${marketplaceOrderId}`, "delivery:rider_location", {
          orderId: marketplaceOrderId,
          deliveryId: deliveryOrder.id,
          lat: event.payload?.lat,
          lng: event.payload?.lng,
          eta: deliveryOrder.eta,
        })
        break
    }

    await db.webhookEvent.update({ where: { eventId }, data: { processedAt: new Date() } })
    return NextResponse.json({ processed: true })
  } catch (e: any) {
    console.error("[porter-webhook] Error:", e.message)
    return NextResponse.json({ processed: false, error: e.message })
  }
}
