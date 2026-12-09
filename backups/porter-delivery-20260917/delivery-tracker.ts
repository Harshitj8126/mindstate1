// ─────────────────────────────────────────────────────────────────────────────
// Delivery Tracker — orchestrates Porter deliveries end-to-end.
// ─────────────────────────────────────────────────────────────────────────────
// Responsibilities:
//   1. Auto-trigger a Porter delivery when an order is confirmed with a drop
//      address (called by confirm_order / kirana-ai-tools.ts).
//   2. Persist delivery + lifecycle timeline to DB (DeliveryOrder).
//   3. Poll active deliveries every 15s, update rider location + ETA + status,
//      and emit realtime updates via socket.io (mini-service on port 3004).
//   4. Provide a clean API for the kirana dashboard "Deliveries" sub-view.
//
// Status timeline (Porter Enterprise):
//   created → assigned → picked_up → en_route → delivered
//                              ↘ cancelled
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "./db"
import {
  createOrder as porterCreateOrder,
  trackOrder as porterTrackOrder,
  cancelOrder as porterCancelOrder,
  getQuote as porterGetQuote,
  serializeSimulationState,
  forceAdvanceSimulation,
  isPorterConfigured,
  PORTER_DEV_MODE,
  type PorterOrderRequest,
  type PorterTrackingResponse,
} from "./porter-service"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface DeliveryOrder {
  id: string
  tenantId: string
  orderInvoiceNumber: string
  orderEventId?: string | null
  porterOrderId?: string | null
  status: string
  vehicleType: string
  fare: number
  eta: number                // drop ETA (store → customer), min
  pickupEta: number           // pickup ETA (rider → store), min
  pickupLat: number
  pickupLng: number
  pickupAddress: string
  dropLat: number
  dropLng: number
  dropAddress: string
  customerName?: string | null
  customerPhone?: string | null
  riderName?: string | null
  riderPhone?: string | null
  riderLat?: number | null
  riderLng?: number | null
  trackingUrl?: string | null
  porterRequestedAt?: Date | null
  riderAssignedAt?: Date | null
  riderStartedAt?: Date | null
  pickedUpAt?: Date | null
  enRouteAt?: Date | null
  deliveredAt?: Date | null
  cancelledAt?: Date | null
  statusHistory: Array<{ status: string; at: string; note?: string }>
  createdAt: Date
  updatedAt: Date
}

export interface CreateDeliveryParams {
  tenantId: string
  orderInvoiceNumber: string
  orderEventId?: string
  pickup: {
    lat: number; lng: number; address: string
    contactName?: string; contactPhone?: string
  }
  drop: {
    lat: number; lng: number; address: string
    contactName?: string; contactPhone?: string
  }
  vehicleType?: string
  packageInfo?: { weight?: string; dimensions?: string; instructions?: string }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function parseHistory(json: string | null | undefined): Array<{ status: string; at: string; note?: string }> {
  if (!json) return []
  try {
    const arr = JSON.parse(json)
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function appendHistory(historyJson: string | null | undefined, status: string, note?: string): string {
  const arr = parseHistory(historyJson)
  arr.push({ status, at: new Date().toISOString(), note })
  return JSON.stringify(arr)
}

function toDeliveryOrder(row: any): DeliveryOrder {
  return {
    id: row.id,
    tenantId: row.tenantId,
    orderInvoiceNumber: row.orderInvoiceNumber,
    orderEventId: row.orderEventId ?? null,
    porterOrderId: row.porterOrderId ?? null,
    status: row.status,
    vehicleType: row.vehicleType,
    fare: row.fare,
    eta: row.eta,
    pickupEta: row.pickupEta ?? 15,
    pickupLat: row.pickupLat,
    pickupLng: row.pickupLng,
    pickupAddress: row.pickupAddress,
    dropLat: row.dropLat,
    dropLng: row.dropLng,
    dropAddress: row.dropAddress,
    customerName: row.customerName ?? null,
    customerPhone: row.customerPhone ?? null,
    riderName: row.riderName ?? null,
    riderPhone: row.riderPhone ?? null,
    riderLat: row.riderLat ?? null,
    riderLng: row.riderLng ?? null,
    trackingUrl: row.trackingUrl ?? null,
    porterRequestedAt: row.porterRequestedAt ?? null,
    riderAssignedAt: row.riderAssignedAt ?? null,
    riderStartedAt: row.riderStartedAt ?? null,
    pickedUpAt: row.pickedUpAt ?? null,
    enRouteAt: row.enRouteAt ?? null,
    deliveredAt: row.deliveredAt ?? null,
    cancelledAt: row.cancelledAt ?? null,
    statusHistory: parseHistory(row.statusHistory),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

// ─── Public API: createDelivery ──────────────────────────────────────────────

export async function createDelivery(params: CreateDeliveryParams): Promise<DeliveryOrder> {
  const request: PorterOrderRequest = {
    pickupDetails: {
      lat: params.pickup.lat,
      lng: params.pickup.lng,
      address: params.pickup.address,
      contactName: params.pickup.contactName || "Store",
      contactPhone: params.pickup.contactPhone || "",
    },
    dropDetails: {
      lat: params.drop.lat,
      lng: params.drop.lng,
      address: params.drop.address,
      contactName: params.drop.contactName || "Customer",
      contactPhone: params.drop.contactPhone || "",
    },
    vehicleType: params.vehicleType || "two_wheeler",
    packageInfo: params.packageInfo,
    externalReference: params.orderInvoiceNumber,
  }

  const porterOrder = await porterCreateOrder(request)
  const now = new Date()

  // Persist the delivery in DB
  const delivery = await db.deliveryOrder.create({
    data: {
      tenantId: params.tenantId,
      orderInvoiceNumber: params.orderInvoiceNumber,
      orderEventId: params.orderEventId ?? null,
      porterOrderId: porterOrder.orderId,
      status: porterOrder.status,
      vehicleType: porterOrder.vehicleType,
      fare: porterOrder.fare,
      eta: porterOrder.eta,
      pickupEta: porterOrder.pickupEta,
      pickupLat: params.pickup.lat,
      pickupLng: params.pickup.lng,
      pickupAddress: params.pickup.address,
      dropLat: params.drop.lat,
      dropLng: params.drop.lng,
      dropAddress: params.drop.address,
      customerName: params.drop.contactName || null,
      customerPhone: params.drop.contactPhone || null,
      riderName: porterOrder.riderName || null,
      riderPhone: porterOrder.riderPhone || null,
      riderLat: porterOrder.riderLat || null,
      riderLng: porterOrder.riderLng || null,
      trackingUrl: porterOrder.trackingUrl || null,
      porterRequestedAt: now,
      riderAssignedAt: porterOrder.status !== "created" ? now : null,
      statusHistory: JSON.stringify([
        { status: "created", at: now.toISOString(), note: "Porter delivery requested" },
        ...(porterOrder.status !== "created" ? [{ status: porterOrder.status, at: now.toISOString(), note: `Rider ${porterOrder.riderName || ""} assigned` }] : []),
      ]),
      // Persist simulation state so it survives API restarts in dev
      simulationState: serializeSimulationState(porterOrder.orderId) || "{}",
    },
  })

  return toDeliveryOrder(delivery)
}

// ─── Public API: getDeliveryQuotes ──────────────────────────────────────────

export async function getDeliveryQuotes(params: {
  pickup: { lat: number; lng: number }
  drop: { lat: number; lng: number }
  vehicleType?: string
}) {
  return porterGetQuote({
    pickup: { lat: params.pickup.lat, lng: params.pickup.lng },
    drop: { lat: params.drop.lat, lng: params.drop.lng },
    vehicleType: params.vehicleType,
  })
}

// ─── Public API: trackDelivery ───────────────────────────────────────────────

export async function trackDelivery(deliveryId: string): Promise<DeliveryOrder | null> {
  const delivery = await db.deliveryOrder.findUnique({ where: { id: deliveryId } })
  if (!delivery) return null

  // Terminal states — no need to call Porter
  if (delivery.status === "delivered" || delivery.status === "cancelled") {
    return toDeliveryOrder(delivery)
  }

  if (delivery.porterOrderId) {
    try {
      const tracking = await porterTrackOrder(delivery.porterOrderId, delivery.simulationState || undefined)
      const updates: any = {}
      if (tracking.status && tracking.status !== "unknown") updates.status = tracking.status
      if (tracking.riderName) updates.riderName = tracking.riderName
      if (tracking.riderPhone) updates.riderPhone = tracking.riderPhone
      if (tracking.riderLat != null) updates.riderLat = tracking.riderLat
      if (tracking.riderLng != null) updates.riderLng = tracking.riderLng
      if (tracking.eta != null) updates.eta = tracking.eta
      if (tracking.pickupEta != null) updates.pickupEta = tracking.pickupEta

      // Lifecycle timestamps
      if (tracking.status === "picked_up" && !delivery.pickedUpAt) {
        updates.pickedUpAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "picked_up", "Goods collected from store")
      }
      if (tracking.status === "en_route" && !delivery.enRouteAt) {
        updates.enRouteAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "en_route", "Rider en route to customer")
      }
      if (tracking.status === "delivered" && !delivery.deliveredAt) {
        updates.deliveredAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "delivered", "Goods delivered to customer")
      }
      if (tracking.status === "assigned" && !delivery.riderAssignedAt) {
        updates.riderAssignedAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "assigned", `Rider ${tracking.riderName || ""} assigned`)
      }

      // Persist latest simulation state in dev mode
      if (PORTER_DEV_MODE) {
        const simState = serializeSimulationState(delivery.porterOrderId)
        if (simState) updates.simulationState = simState
      }

      if (Object.keys(updates).length > 0) {
        const updated = await db.deliveryOrder.update({
          where: { id: deliveryId },
          data: updates,
        })
        return toDeliveryOrder(updated)
      }
    } catch (err: any) {
      console.error("[delivery-tracker] trackDelivery failed:", err?.message)
    }
  }

  return toDeliveryOrder(delivery)
}

// ─── Public API: cancelDelivery ──────────────────────────────────────────────

export async function cancelDelivery(deliveryId: string, reason?: string): Promise<{ success: boolean; message: string }> {
  const delivery = await db.deliveryOrder.findUnique({ where: { id: deliveryId } })
  if (!delivery) return { success: false, message: "Delivery not found" }

  if (delivery.porterOrderId) {
    const result = await porterCancelOrder(delivery.porterOrderId)
    if (!result.success) return result
  }

  await db.deliveryOrder.update({
    where: { id: deliveryId },
    data: {
      status: "cancelled",
      cancelledAt: new Date(),
      statusHistory: appendHistory(delivery.statusHistory, "cancelled", reason || "Cancelled by store"),
    },
  })
  return { success: true, message: "Delivery cancelled" }
}

// ─── Public API: listDeliveries (for dashboard) ──────────────────────────────

export async function listDeliveries(params: {
  tenantId: string
  status?: string[] // filter by status set
  limit?: number
  includeOrderEvent?: boolean
}): Promise<DeliveryOrder[]> {
  const where: any = { tenantId: params.tenantId }
  if (params.status && params.status.length > 0) {
    where.status = { in: params.status }
  }

  const rows = await db.deliveryOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: params.limit || 50,
  })

  return rows.map(toDeliveryOrder)
}

// ─── Public API: getDeliveryByInvoice ────────────────────────────────────────

export async function getDeliveryByInvoice(tenantId: string, invoiceNumber: string): Promise<DeliveryOrder | null> {
  const row = await db.deliveryOrder.findFirst({
    where: { tenantId, orderInvoiceNumber: invoiceNumber },
    orderBy: { createdAt: "desc" },
  })
  return row ? toDeliveryOrder(row) : null
}

// ─── Public API: pollActiveDeliveries ─────────────────────────────────────────
// Called by the scheduler / realtime mini-service every 15 seconds.
// Returns the list of updated deliveries for socket.io emission.

export async function pollActiveDeliveries(tenantId?: string): Promise<{
  updated: DeliveryOrder[]
  active: number
}> {
  const where: any = {
    status: { in: ["created", "assigned", "picked_up", "en_route"] },
  }
  if (tenantId) where.tenantId = tenantId

  const active = await db.deliveryOrder.findMany({ where, take: 100 })
  const updated: DeliveryOrder[] = []

  for (const delivery of active) {
    if (!delivery.porterOrderId) continue
    try {
      const tracking = await porterTrackOrder(delivery.porterOrderId, delivery.simulationState || undefined)
      const updates: any = {}
      if (tracking.status && tracking.status !== "unknown" && tracking.status !== delivery.status) {
        updates.status = tracking.status
      }
      if (tracking.riderName && tracking.riderName !== delivery.riderName) updates.riderName = tracking.riderName
      if (tracking.riderPhone && tracking.riderPhone !== delivery.riderPhone) updates.riderPhone = tracking.riderPhone
      if (tracking.riderLat != null) updates.riderLat = tracking.riderLat
      if (tracking.riderLng != null) updates.riderLng = tracking.riderLng
      if (tracking.eta != null) updates.eta = tracking.eta
      if (tracking.pickupEta != null) updates.pickupEta = tracking.pickupEta

      // Lifecycle timestamps + history
      if (tracking.status === "picked_up" && !delivery.pickedUpAt) {
        updates.pickedUpAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "picked_up", "Goods collected from store")
      }
      if (tracking.status === "en_route" && !delivery.enRouteAt) {
        updates.enRouteAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "en_route", "Rider en route to customer")
      }
      if (tracking.status === "delivered" && !delivery.deliveredAt) {
        updates.deliveredAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "delivered", "Goods delivered to customer")
      }
      if (tracking.status === "assigned" && !delivery.riderAssignedAt) {
        updates.riderAssignedAt = new Date()
        updates.statusHistory = appendHistory(delivery.statusHistory, "assigned", `Rider ${tracking.riderName || ""} assigned`)
      }

      if (PORTER_DEV_MODE) {
        const simState = serializeSimulationState(delivery.porterOrderId)
        if (simState) updates.simulationState = simState
      }

      if (Object.keys(updates).length > 0) {
        const updatedRow = await db.deliveryOrder.update({
          where: { id: delivery.id },
          data: updates,
        })
        updated.push(toDeliveryOrder(updatedRow))
      } else {
        // Even if nothing changed in DB, return the current state for the socket emission
        updated.push(toDeliveryOrder(delivery))
      }
    } catch (err: any) {
      console.error(`[delivery-tracker] poll failed for ${delivery.id}:`, err?.message)
    }
  }

  return { updated, active: active.length }
}

// ─── Public API: autoCreateDeliveryForOrder ──────────────────────────────────
// Called by confirm_order in kirana-ai-tools.ts when a customer has provided
// a drop address. Returns the created delivery, or null if address is missing.

export async function autoCreateDeliveryForOrder(params: {
  tenantId: string
  orderInvoiceNumber: string
  orderEventId?: string
  customerName?: string | null
  customerPhone?: string | null
  dropAddress?: string | null
  dropLat?: number | null
  dropLng?: number | null
  storeLat?: number | null
  storeLng?: number | null
  storeAddress?: string | null
  storeName?: string | null
  storePhone?: string | null
  vehicleType?: string
  packageInstructions?: string
}): Promise<DeliveryOrder | null> {
  // Need drop coordinates + store coordinates
  if (!params.dropLat || !params.dropLng) {
    console.warn("[delivery-tracker] autoCreateDeliveryForOrder: missing drop coordinates")
    return null
  }
  if (!params.storeLat || !params.storeLng) {
    console.warn("[delivery-tracker] autoCreateDeliveryForOrder: missing store coordinates")
    return null
  }

  // Idempotency: don't double-create
  const existing = await db.deliveryOrder.findFirst({
    where: {
      tenantId: params.tenantId,
      orderInvoiceNumber: params.orderInvoiceNumber,
      status: { not: "cancelled" },
    },
  })
  if (existing) return toDeliveryOrder(existing)

  return await createDelivery({
    tenantId: params.tenantId,
    orderInvoiceNumber: params.orderInvoiceNumber,
    orderEventId: params.orderEventId,
    pickup: {
      lat: params.storeLat,
      lng: params.storeLng,
      address: params.storeAddress || params.storeName || "Store",
      contactName: params.storeName || "Store",
      contactPhone: params.storePhone || "",
    },
    drop: {
      lat: params.dropLat,
      lng: params.dropLng,
      address: params.dropAddress || "Customer address",
      contactName: params.customerName || "Customer",
      contactPhone: params.customerPhone || "",
    },
    vehicleType: params.vehicleType || "two_wheeler",
    packageInfo: params.packageInstructions ? { instructions: params.packageInstructions } : undefined,
  })
}

// ─── Public API: simulateAdvance (dev-only) ──────────────────────────────────
// For e2e tests: force a delivery to advance to the next status without
// waiting for the wall-clock simulation.

export async function simulateAdvance(deliveryId: string, toStatus?: "picked_up" | "en_route" | "delivered"): Promise<DeliveryOrder | null> {
  if (!PORTER_DEV_MODE) {
    throw new Error("simulateAdvance is only available in dev mode (no PORTER_API_KEY)")
  }

  const delivery = await db.deliveryOrder.findUnique({ where: { id: deliveryId } })
  if (!delivery || !delivery.porterOrderId) return null

  // Determine next status if not provided
  const next = toStatus ||
    (delivery.status === "created" ? "picked_up" :
     delivery.status === "assigned" ? "picked_up" :
     delivery.status === "picked_up" ? "en_route" :
     delivery.status === "en_route" ? "delivered" : null)

  if (!next) return toDeliveryOrder(delivery)

  const ok = forceAdvanceSimulation(delivery.porterOrderId, next)
  if (!ok) {
    // Simulation state not in memory — try restoring from DB
    if (delivery.simulationState && delivery.simulationState !== "{}") {
      // Trigger a track call which will restore state
      await porterTrackOrder(delivery.porterOrderId, delivery.simulationState)
      forceAdvanceSimulation(delivery.porterOrderId, next)
    } else {
      return null
    }
  }

  // Now track to update DB
  return await trackDelivery(deliveryId)
}

// ─── Public API: getStatusTimeline ───────────────────────────────────────────

export function getStatusTimeline(delivery: DeliveryOrder): Array<{ status: string; label: string; at?: string; done: boolean }> {
  const STAGES = [
    { status: "created", label: "Porter Requested" },
    { status: "assigned", label: "Rider Assigned" },
    { status: "picked_up", label: "Picked Up From Store" },
    { status: "en_route", label: "En Route To Customer" },
    { status: "delivered", label: "Delivered" },
  ]

  const historyMap = new Map<string, string>()
  for (const h of delivery.statusHistory) {
    if (!historyMap.has(h.status)) historyMap.set(h.status, h.at)
  }

  const currentIdx = STAGES.findIndex(s => s.status === delivery.status)
  return STAGES.map((s, idx) => ({
    status: s.status,
    label: s.label,
    at: historyMap.get(s.status),
    done: idx <= currentIdx || delivery.status === "delivered",
  }))
}

// ─── Public API: handlePorterWebhook ────────────────────────────────────────
// Process an inbound webhook from Porter Enterprise (status update).

export async function handlePorterWebhook(payload: {
  order_id?: string
  event?: string
  status?: string
  rider?: { name?: string; phone?: string; lat?: number; lng?: number }
  eta_minutes?: number
  pickup_eta_minutes?: number
  drop_eta_minutes?: number
}): Promise<DeliveryOrder | null> {
  if (!payload.order_id) return null

  const delivery = await db.deliveryOrder.findFirst({
    where: { porterOrderId: payload.order_id },
  })
  if (!delivery) return null

  const newStatus = payload.status || payload.event || ""
  const updates: any = {}

  if (newStatus && newStatus !== delivery.status) {
    updates.status = newStatus
    updates.statusHistory = appendHistory(delivery.statusHistory, newStatus, `Porter webhook: ${payload.event || newStatus}`)
  }

  if (payload.rider) {
    if (payload.rider.name) updates.riderName = payload.rider.name
    if (payload.rider.phone) updates.riderPhone = payload.rider.phone
    if (payload.rider.lat != null) updates.riderLat = payload.rider.lat
    if (payload.rider.lng != null) updates.riderLng = payload.rider.lng
  }

  if (payload.eta_minutes != null) updates.eta = payload.eta_minutes
  if (payload.pickup_eta_minutes != null) updates.pickupEta = payload.pickup_eta_minutes

  // Lifecycle timestamps
  if (newStatus === "assigned" && !delivery.riderAssignedAt) updates.riderAssignedAt = new Date()
  if (newStatus === "picked_up" && !delivery.pickedUpAt) updates.pickedUpAt = new Date()
  if (newStatus === "en_route" && !delivery.enRouteAt) updates.enRouteAt = new Date()
  if (newStatus === "delivered" && !delivery.deliveredAt) updates.deliveredAt = new Date()
  if (newStatus === "cancelled" && !delivery.cancelledAt) updates.cancelledAt = new Date()

  if (Object.keys(updates).length > 0) {
    const updated = await db.deliveryOrder.update({
      where: { id: delivery.id },
      data: updates,
    })
    return toDeliveryOrder(updated)
  }

  return toDeliveryOrder(delivery)
}
