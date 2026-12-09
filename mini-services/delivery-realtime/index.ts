// ─────────────────────────────────────────────────────────────────────────────
// delivery-realtime — socket.io mini-service on port 3004.
// ─────────────────────────────────────────────────────────────────────────────
// Subscribed dashboard clients receive `delivery:update` events with the latest
// rider location + ETA + status. The service polls the Porter simulator (in
// dev) or the real Porter API every 5 seconds for all active deliveries and
// broadcasts diffs to the right tenant room.
//
// Frontend (dashboard + customer live tracking) connects via:
//   io("/?XTransformPort=3004")
//
// Events (server → client):
//   - delivery:update           { delivery: DeliveryOrder }
//   - delivery:list             { deliveries: DeliveryOrder[] }  (on subscribe)
//   - delivery:delivered        { deliveryId, invoiceNumber }
//
// Events (client → server):
//   - subscribe:tenant         { tenantId }     → joins room tenant:<id>
//   - subscribe:delivery        { deliveryId }  → joins room delivery:<id>
//   - unsubscribe:delivery      { deliveryId }
// ─────────────────────────────────────────────────────────────────────────────

import { createServer } from "http"
import { Server } from "socket.io"
import { PrismaClient } from "@prisma/client"

const PORT = 3004
const POLL_INTERVAL_MS = 5000

const db = new PrismaClient()

interface DeliveryRow {
  id: string
  tenantId: string
  orderInvoiceNumber: string
  orderEventId: string | null
  porterOrderId: string | null
  status: string
  vehicleType: string
  fare: number
  eta: number
  pickupEta: number
  pickupLat: number
  pickupLng: number
  pickupAddress: string
  dropLat: number
  dropLng: number
  dropAddress: string
  customerName: string | null
  customerPhone: string | null
  riderName: string | null
  riderPhone: string | null
  riderLat: number | null
  riderLng: number | null
  trackingUrl: string | null
  porterRequestedAt: Date | null
  riderAssignedAt: Date | null
  riderStartedAt: Date | null
  pickedUpAt: Date | null
  enRouteAt: Date | null
  deliveredAt: Date | null
  cancelledAt: Date | null
  statusHistory: string
  simulationState: string
  createdAt: Date
  updatedAt: Date
}

// ─── Port
// ─── Porter API helpers (mirror of src/lib/porter-service.ts but standalone) ─
// We re-implement the minimal tracker here so the mini-service is self-contained
// (no transpile step needed). Production: replace with real Porter API calls.

const PORTER_API_BASE = process.env.PORTER_API_BASE || "https://api.porter.in"
const PORTER_API_KEY = process.env.PORTER_API_KEY || ""
const PORTER_DEV_MODE = !PORTER_API_KEY
const SIM_SPEED_MULT = Number(process.env.PORTER_SIM_SPEED_MULT || "5")

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function interpolate(lat1: number, lng1: number, lat2: number, lng2: number, frac: number) {
  return { lat: lat1 + (lat2 - lat1) * frac, lng: lng1 + (lng2 - lng1) * frac }
}

const VEHICLE_SPEED_KPH: Record<string, number> = {
  two_wheeler: 30, three_wheeler: 22, tempo: 18,
}

interface SimState {
  orderId: string
  originLat: number
  originLng: number
  pickupLat: number
  pickupLng: number
  dropLat: number
  dropLng: number
  vehicleType: string
  riderName: string
  riderPhone: string
  assignedAt: number
  pickupDistanceKm: number
  dropDistanceKm: number
  pickupDurationMin: number
  dropDurationMin: number
  fare: number
  trackingUrl: string
}

function computeSimulatedPosition(state: SimState, now: number) {
  const elapsedMin = (now - state.assignedAt) / 60000 / SIM_SPEED_MULT
  const pickupDurationMin = state.pickupDurationMin
  const dropDurationMin = state.dropDurationMin

  if (elapsedMin < pickupDurationMin) {
    const frac = Math.min(1, elapsedMin / pickupDurationMin)
    const pos = interpolate(state.originLat, state.originLng, state.pickupLat, state.pickupLng, frac)
    return {
      riderLat: pos.lat, riderLng: pos.lng,
      status: "assigned", currentLeg: "pickup" as const,
      pickupEta: Math.ceil(pickupDurationMin - elapsedMin),
      dropEta: Math.ceil(dropDurationMin),
      pickedUpAt: null, deliveredAt: null,
    }
  } else if (elapsedMin < pickupDurationMin + dropDurationMin) {
    const dropElapsed = elapsedMin - pickupDurationMin
    const frac = Math.min(1, dropElapsed / dropDurationMin)
    const pos = interpolate(state.pickupLat, state.pickupLng, state.dropLat, state.dropLng, frac)
    return {
      riderLat: pos.lat, riderLng: pos.lng,
      status: "en_route", currentLeg: "drop" as const,
      pickupEta: 0, dropEta: Math.ceil(dropDurationMin - dropElapsed),
      pickedUpAt: state.assignedAt + pickupDurationMin * 60000,
      deliveredAt: null,
    }
  } else {
    return {
      riderLat: state.dropLat, riderLng: state.dropLng,
      status: "delivered", currentLeg: "delivered" as const,
      pickupEta: 0, dropEta: 0,
      pickedUpAt: state.assignedAt + pickupDurationMin * 60000,
      deliveredAt: state.assignedAt + (pickupDurationMin + dropDurationMin) * 60000,
    }
  }
}

async function trackPorterOrder(delivery: DeliveryRow): Promise<Partial<DeliveryRow> | null> {
  if (!delivery.porterOrderId) return null

  // Production: hit the real Porter API
  if (!PORTER_DEV_MODE) {
    try {
      const res = await fetch(`${PORTER_API_BASE}/v1/orders/${delivery.porterOrderId}/track`, {
        headers: {
          Authorization: `Bearer ${PORTER_API_KEY}`,
          "x-api-key": PORTER_API_KEY,
        },
      })
      if (!res.ok) return null
      const data = await res.json()
      const status = data.status || "unknown"
      if (status === "unknown") return null
      const updates: Partial<DeliveryRow> = { status }
      if (data.rider?.lat != null) updates.riderLat = data.rider.lat
      if (data.rider?.lng != null) updates.riderLng = data.rider.lng
      if (data.rider?.name) updates.riderName = data.rider.name
      if (data.rider?.phone) updates.riderPhone = data.rider.phone
      if (data.eta_minutes != null) updates.eta = data.eta_minutes
      if (data.pickup_eta_minutes != null) updates.pickupEta = data.pickup_eta_minutes
      return updates
    } catch (err: any) {
      console.error("[delivery-realtime] Porter track failed:", err?.message)
      return null
    }
  }

  // Dev: simulate
  let state: SimState | null = null
  if (delivery.simulationState && delivery.simulationState !== "{}") {
    try {
      const parsed = JSON.parse(delivery.simulationState)
      state = {
        orderId: delivery.porterOrderId,
        originLat: parsed.originLat,
        originLng: parsed.originLng,
        pickupLat: parsed.pickupLat,
        pickupLng: parsed.pickupLng,
        dropLat: parsed.dropLat,
        dropLng: parsed.dropLng,
        vehicleType: parsed.vehicleType,
        riderName: parsed.riderName,
        riderPhone: parsed.riderPhone,
        assignedAt: parsed.assignedAt,
        pickupDistanceKm: parsed.pickupDistanceKm,
        dropDistanceKm: parsed.dropDistanceKm,
        pickupDurationMin: parsed.pickupDurationMin,
        dropDurationMin: parsed.dropDurationMin,
        fare: parsed.fare,
        trackingUrl: parsed.trackingUrl,
      }
    } catch {}
  }
  if (!state) return null

  const pos = computeSimulatedPosition(state, Date.now())

  const updates: Partial<DeliveryRow> = {
    riderLat: pos.riderLat,
    riderLng: pos.riderLng,
    status: pos.status,
    pickupEta: pos.pickupEta,
    eta: pos.dropEta,
  }

  // Lifecycle timestamps
  if (pos.status === "picked_up" || pos.status === "en_route" || pos.status === "delivered") {
    if (!delivery.pickedUpAt && pos.pickedUpAt) updates.pickedUpAt = new Date(pos.pickedUpAt)
  }
  if (pos.status === "en_route" || pos.status === "delivered") {
    if (!delivery.enRouteAt) updates.enRouteAt = new Date()
  }
  if (pos.status === "delivered") {
    if (!delivery.deliveredAt && pos.deliveredAt) updates.deliveredAt = new Date(pos.deliveredAt)
  }
  return updates
}

function appendHistory(historyJson: string, status: string, note?: string): string {
  let arr: any[] = []
  try { arr = JSON.parse(historyJson) } catch {}
  arr.push({ status, at: new Date().toISOString(), note })
  return JSON.stringify(arr)
}

// ─── HTTP + Socket.io server ────────────────────────────────────────────────

const httpServer = createServer((req, res) => {
  // Health check endpoint
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ ok: true, service: "delivery-realtime", port: PORT, devMode: PORTER_DEV_MODE }))
    return
  }

  // ─── /broadcast — let external processes (e.g. the Next.js Porter webhook)
  //     fire socket.io events on the connected clients. Used by the ASSET
  //     Phase 5 live tracking flow: when the Porter webhook updates an
  //     order/delivery, it POSTs to /broadcast so the consumer's dashboard
  //     updates immediately (instead of waiting up to 5s for the next poll).
  //     Body: { room: "delivery:<id>" | "order:<id>", event: string, payload: any }
  if (req.url === "/broadcast" && req.method === "POST") {
    let body = ""
    req.on("data", (chunk) => { body += chunk })
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body || "{}")
        const { room, event, payload } = parsed
        if (!room || !event) {
          res.writeHead(400, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: "room + event required" }))
          return
        }
        io.to(room).emit(event, payload || {})
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: true, room, event, emitted: true }))
      } catch (e: any) {
        res.writeHead(400, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ error: e?.message || "Invalid JSON" }))
      }
    })
    return
  }

  res.writeHead(404, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ error: "Not found" }))
})

const io = new Server(httpServer, {
  path: "/",
  cors: { origin: "*", methods: ["GET", "POST"] },
  pingTimeout: 60000,
  pingInterval: 25000,
})

io.on("connection", (socket) => {
  console.log(`[delivery-realtime] client connected: ${socket.id}`)

  socket.on("subscribe:tenant", (data: { tenantId: string }) => {
    if (!data?.tenantId) return
    socket.join(`tenant:${data.tenantId}`)
    console.log(`[delivery-realtime] ${socket.id} subscribed to tenant:${data.tenantId}`)
    // Send current active deliveries immediately
    db.deliveryOrder.findMany({
      where: { tenantId: data.tenantId, status: { in: ["created", "assigned", "picked_up", "en_route"] } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }).then((rows) => {
      socket.emit("delivery:list", { deliveries: rows })
    }).catch((err) => {
      console.error("[delivery-realtime] list fetch failed:", err?.message)
    })
  })

  socket.on("subscribe:delivery", (data: { deliveryId: string }) => {
    if (!data?.deliveryId) return
    socket.join(`delivery:${data.deliveryId}`)
    console.log(`[delivery-realtime] ${socket.id} subscribed to delivery:${data.deliveryId}`)
    db.deliveryOrder.findUnique({ where: { id: data.deliveryId } }).then((row) => {
      if (row) socket.emit("delivery:update", { delivery: row })
    }).catch(() => {})
  })

  socket.on("unsubscribe:delivery", (data: { deliveryId: string }) => {
    if (!data?.deliveryId) return
    socket.leave(`delivery:${data.deliveryId}`)
  })

  socket.on("ping", () => socket.emit("pong", { at: Date.now() }))

  socket.on("disconnect", () => {
    console.log(`[delivery-realtime] client disconnected: ${socket.id}`)
  })
})

// ─── Poller: every 5s, fetch all active deliveries, update DB + emit updates ─

async function pollAndEmit() {
  try {
    const active = await db.deliveryOrder.findMany({
      where: { status: { in: ["created", "assigned", "picked_up", "en_route"] } },
      take: 100,
    })

    for (const delivery of active) {
      try {
        const updates = await trackPorterOrder(delivery as unknown as DeliveryRow)
        if (!updates) continue

        // Append history if status changed
        const finalUpdates: any = { ...updates }
        if (updates.status && updates.status !== delivery.status) {
          const note =
            updates.status === "assigned" ? `Rider ${updates.riderName || delivery.riderName || ""} assigned` :
            updates.status === "picked_up" ? "Goods collected from store" :
            updates.status === "en_route" ? "Rider en route to customer" :
            updates.status === "delivered" ? "Goods delivered to customer" :
            `Status: ${updates.status}`
          finalUpdates.statusHistory = appendHistory(delivery.statusHistory, updates.status, note)
        }

        const updated = await db.deliveryOrder.update({
          where: { id: delivery.id },
          data: finalUpdates,
        })

        // Emit to tenant room
        io.to(`tenant:${delivery.tenantId}`).emit("delivery:update", { delivery: updated })
        // Emit to delivery-specific room (customer live tracking)
        io.to(`delivery:${delivery.id}`).emit("delivery:update", { delivery: updated })

        if (updated.status === "delivered") {
          io.to(`tenant:${delivery.tenantId}`).emit("delivery:delivered", {
            deliveryId: updated.id,
            invoiceNumber: updated.orderInvoiceNumber,
          })
          io.to(`delivery:${delivery.id}`).emit("delivery:delivered", {
            deliveryId: updated.id,
            invoiceNumber: updated.orderInvoiceNumber,
          })
        }
      } catch (err: any) {
        console.error(`[delivery-realtime] poll failed for ${delivery.id}:`, err?.message)
      }
    }
  } catch (err: any) {
    console.error("[delivery-realtime] poll cycle failed:", err?.message)
  }
}

setInterval(pollAndEmit, POLL_INTERVAL_MS)
// Run an initial poll immediately on startup
setTimeout(pollAndEmit, 1000)

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`[delivery-realtime] listening on 0.0.0.0:${PORT} (dev mode: ${PORTER_DEV_MODE}, sim speed ×${SIM_SPEED_MULT})`)
})

// ─── Graceful shutdown ──────────────────────────────────────────────────────
process.on("SIGTERM", async () => {
  console.log("[delivery-realtime] SIGTERM received, shutting down...")
  io.close()
  httpServer.close()
  await db.$disconnect()
  process.exit(0)
})

process.on("SIGINT", async () => {
  console.log("[delivery-realtime] SIGINT received, shutting down...")
  io.close()
  httpServer.close()
  await db.$disconnect()
  process.exit(0)
})
