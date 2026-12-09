// ─────────────────────────────────────────────────────────────────────────────
// clinic-realtime — socket.io mini-service on port 3030.
// ─────────────────────────────────────────────────────────────────────────────
// Mirrors the existing `mini-services/delivery-realtime/index.ts` (port 3004).
//
// Subscribed dashboard clients (clinic dashboard) join room `clinic:<tenantId>`.
// ASSET app joins room `consumer:<consumerId>`.
// On every bookSlot/cancel/reschedule/check-in/complete/waitlist-promote/
// reminder-sent, the booking-service publishes an event via HTTP POST to:
//   POST http://localhost:3030/publish  body: { room, event, payload }
// The mini-service broadcasts to all subscribers in that room.
//
// Frontend (clinic dashboard + ASSET mobile app) connects via:
//   io("/?XTransformPort=3030")
//
// Events (server → client):
//   slot:booked              { appointment: ClinicAppointment }
//   slot:cancelled           { appointmentId, reason, promotedAppointmentId? }
//   slot:rescheduled         { oldAppointmentId, newAppointment }
//   waitlist:promoted        { waitlistId, newAppointmentId, patientPhone }
//   appointment:checked_in   { appointmentId, tokenNumber }
//   appointment:completed    { appointmentId, diagnosis?, prescriptionId? }
//   reminder:sent            { appointmentId, reminderType, channel }
//
// Events (client → server):
//   subscribe:clinic         { tenantId } → joins room `clinic:<tenantId>`
//   subscribe:consumer       { consumerId } → joins room `consumer:<consumerId>`
//   unsubscribe:clinic        { tenantId }
//   unsubscribe:consumer     { consumerId }
//
// HTTP endpoints (called by booking-service / reminder-service cross-process):
//   GET  /health                → 200 { ok: true, service: "clinic-realtime", port: 3030 }
//   POST /publish               → 200 { ok: true, recipients: <count> }
//        body: { room: string, event: string, payload: any }
//
// ─────────────────────────────────────────────────────────────────────────────

import { createServer } from "http"
import { Server } from "socket.io"

const PORT = 3030

// ─── HTTP server ─────────────────────────────────────────────────────────────
const httpServer = createServer((req, res) => {
  // CORS pre-flight
  res.setHeader("Access-Control-Allow-Origin", "*")
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type")
  if (req.method === "OPTIONS") {
    res.writeHead(204)
    res.end()
    return
  }

  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ ok: true, service: "clinic-realtime", port: PORT }))
    return
  }

  if (req.url === "/publish" && req.method === "POST") {
    let body = ""
    req.on("data", (chunk) => { body += chunk.toString() })
    req.on("end", () => {
      try {
        const { room, event, payload } = JSON.parse(body || "{}")
        if (!room || !event) {
          res.writeHead(400, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ ok: false, error: "room + event required" }))
          return
        }
        const recipients = io.to(room).emit(event, payload)
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: true, recipients }))
      } catch (err: any) {
        res.writeHead(422, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: false, error: err?.message || "Invalid JSON" }))
      }
    })
    return
  }

  res.writeHead(404, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ error: "Not found" }))
})

// ─── socket.io server (path: /socket.io/ — the default) ──────────────────────
// KEY FIX: original clinic-realtime used path: "/" which caused socket.io to
// intercept ALL HTTP requests including /health → "Transport unknown" error.
// Using the default /socket.io/ path lets HTTP endpoints + WS coexist.
const io = new Server(httpServer, {
  path: "/socket.io/",
  cors: { origin: "*", methods: ["GET", "POST"] },
})

// ─── Connection handler ─────────────────────────────────────────────────────
io.on("connection", (socket) => {
  console.log(`[clinic-realtime] client connected: ${socket.id}`)

  // subscribe:clinic { tenantId } → joins room `clinic:<tenantId>`
  socket.on("subscribe:clinic", ({ tenantId }: { tenantId: string }) => {
    if (!tenantId) return
    const room = `clinic:${tenantId}`
    socket.join(room)
    socket.emit("subscribed", { room })
    console.log(`[clinic-realtime] ${socket.id} joined ${room}`)
  })

  // subscribe:consumer { consumerId } → joins room `consumer:<consumerId>`
  socket.on("subscribe:consumer", ({ consumerId }: { consumerId: string }) => {
    if (!consumerId) return
    const room = `consumer:${consumerId}`
    socket.join(room)
    socket.emit("subscribed", { room })
    console.log(`[clinic-realtime] ${socket.id} joined ${room}`)
  })

  // unsubscribe:clinic { tenantId } → leaves room `clinic:<tenantId>`
  socket.on("unsubscribe:clinic", ({ tenantId }: { tenantId: string }) => {
    if (!tenantId) return
    const room = `clinic:${tenantId}`
    socket.leave(room)
    console.log(`[clinic-realtime] ${socket.id} left ${room}`)
  })

  // unsubscribe:consumer { consumerId } → leaves room `consumer:<consumerId>`
  socket.on("unsubscribe:consumer", ({ consumerId }: { consumerId: string }) => {
    if (!consumerId) return
    const room = `consumer:${consumerId}`
    socket.leave(room)
    console.log(`[clinic-realtime] ${socket.id} left ${room}`)
  })

  // ping for keep-alive
  socket.on("ping", () => socket.emit("pong"))

  socket.on("disconnect", (reason) => {
    console.log(`[clinic-realtime] client disconnected: ${socket.id} (${reason})`)
  })
})

// ─── Start ───────────────────────────────────────────────────────────────────
httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`[clinic-realtime] socket.io listening on port ${PORT}`)
  console.log(`[clinic-realtime]   GET  /health        → health check`)
  console.log(`[clinic-realtime]   POST /publish       → broadcast event to room`)
  console.log(`[clinic-realtime]   WS   /socket.io/     → client subscriptions`)
})

// ─── Graceful shutdown ───────────────────────────────────────────────────────
process.on("SIGINT", () => {
  console.log("[clinic-realtime] SIGINT received, shutting down...")
  io.close(() => httpServer.close(() => process.exit(0)))
})
process.on("SIGTERM", () => {
  console.log("[clinic-realtime] SIGTERM received, shutting down...")
  io.close(() => httpServer.close(() => process.exit(0)))
})
