// mini-services/copilot-realtime/index.ts
//
// Phase E4 — Socket.IO mini-service for the AI Copilot frontend bridge.
//
// Port: 3006 (delivery=3004, clinic=3030, ml-inference=3005, copilot=3006)
//
// Two channels:
//   1. Frontend subscribers connect via Socket.IO and join `tenant:<id>` rooms
//      to receive `copilot:navigate`, `copilot:approval:new`, `copilot:approval:resolved`
//      events.
//   2. The Next.js backend (the `frontend:navigate` tool handler) POSTs to
//      `/publish` to broadcast an event to a room — the server emits it to
//      all connected subscribers.
//
// Connection pattern (frontend):
//   io("/", { query: { XTransformPort: "3006" }, transports: ["polling","websocket"] })
//   socket.emit("subscribe:tenant", { tenantId })
//   socket.on("copilot:navigate", ({ tab, subTab, prefill }) => { ... })
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E4)

import { createServer } from "http"
import { Server } from "socket.io"

const PORT = 3006

const httpServer = createServer((req, res) => {
  // ─── Health check ─────────────────────────────────────────────────────
  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({ ok: true, service: "copilot-realtime", port: PORT, connectedClients: io.engine.clientsCount }))
    return
  }

  // ─── POST /publish — broadcast an event to a room ────────────────────
  // Body: { room: string, event: string, payload: any }
  // The Next.js backend uses this to emit copilot:navigate / copilot:approval:*
  // events to the frontend subscribers in a tenant's room.
  if (req.url === "/publish" && req.method === "POST") {
    let body = ""
    req.on("data", (chunk) => { body += chunk })
    req.on("end", () => {
      try {
        const { room, event, payload } = JSON.parse(body || "{}")
        if (!room || !event) {
          res.writeHead(400, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ ok: false, error: "room and event are required" }))
          return
        }
        io.to(room).emit(event, payload)
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: true, room, event, recipients: io.sockets.adapter.rooms.get(room)?.size || 0 }))
      } catch (err: any) {
        res.writeHead(400, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: false, error: err?.message || "Invalid JSON" }))
      }
    })
    return
  }

  // 404
  res.writeHead(404, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ error: "Not found" }))
})

const io = new Server(httpServer, {
  path: "/",
  cors: { origin: "*", methods: ["GET", "POST"] },
  pingTimeout: 60000,
  pingInterval: 25000,
})

// ─── Socket.IO connection handler ──────────────────────────────────────
io.on("connection", (socket) => {
  console.log(`[copilot-realtime] client connected: ${socket.id}`)

  // Subscribe to a tenant's room — the frontend sends this on connect
  // so it receives all copilot:navigate / copilot:approval:* events for
  // its tenant.
  socket.on("subscribe:tenant", ({ tenantId }: { tenantId: string }) => {
    if (!tenantId) return
    socket.join(`tenant:${tenantId}`)
    console.log(`[copilot-realtime] ${socket.id} joined tenant:${tenantId}`)
  })

  socket.on("unsubscribe:tenant", ({ tenantId }: { tenantId: string }) => {
    if (!tenantId) return
    socket.leave(`tenant:${tenantId}`)
    console.log(`[copilot-realtime] ${socket.id} left tenant:${tenantId}`)
  })

  socket.on("disconnect", (reason) => {
    console.log(`[copilot-realtime] client disconnected: ${socket.id} (${reason})`)
  })
})

httpServer.listen(PORT, () => {
  console.log(`[copilot-realtime] Socket.IO server listening on port ${PORT}`)
  console.log(`[copilot-realtime] Frontend connects via: io("/", { query: { XTransformPort: "${PORT}" } })`)
  console.log(`[copilot-realtime] Backend publishes via: POST http://127.0.0.1:${PORT}/publish`)
})

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("[copilot-realtime] SIGTERM received, shutting down...")
  io.close(() => httpServer.close(() => process.exit(0)))
})
process.on("SIGINT", () => {
  console.log("[copilot-realtime] SIGINT received, shutting down...")
  io.close(() => httpServer.close(() => process.exit(0)))
})
