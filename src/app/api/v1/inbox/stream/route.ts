import { NextRequest } from "next/server"
import { getAuthFromRequest } from "@/lib/auth"
import { db } from "@/lib/db"
import { subscribeInboxEvents, type InboxEvent } from "@/lib/inbox-event-bus"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — UNIFIED INBOX SSE STREAM
//
// GET /api/v1/inbox/stream
//
// Genuine push (not polling). The Route Handler returns a `text/event-stream`
// ReadableStream. The connection stays open indefinitely; the server pushes
// `new_message` + `conversation_update` events whenever they happen on the
// tenant. A keep-alive comment is sent every 25s to prevent proxies from
// closing the connection.
//
// Auth: cookie-based JWT. The browser's EventSource API sends cookies
// automatically for same-origin requests.
//
// Event format:
//   event: new_message
//   data: {"conversationId":"...", "message":{...}}
//
//   event: conversation_update
//   data: {"conversationId":"...", "update":{...}}
//
//   : keep-alive
// ════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function sseEncode(eventType: string, data: unknown): string {
  const body = typeof data === "string" ? data : JSON.stringify(data)
  return `event: ${eventType}\ndata: ${body}\n\n`
}

export async function GET(req: NextRequest) {
  const payload = getAuthFromRequest(req)
  if (!payload) {
    return new Response(JSON.stringify({ error: "Not authenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })
  }
  const tenantId = payload.tenantId

  // Sanity check — confirm the user is still active. Soft-deleted teammates
  // get an immediate 401 (their cookie may not have been cleared yet).
  const user = await db.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, isActive: true, tenantId: true },
  })
  if (!user || user.isActive === false || user.tenantId !== tenantId) {
    return new Response(JSON.stringify({ error: "Not authenticated" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // 1. Push an initial "ready" comment so the client knows the connection
      // is established and subscribed.
      try {
        controller.enqueue(encoder.encode(`: connected\n\n`))
      } catch {
        return
      }

      // 2. Subscribe to the per-tenant event bus.
      const unsubscribe = subscribeInboxEvents(tenantId, (event: InboxEvent) => {
        try {
          controller.enqueue(encoder.encode(sseEncode(event.type, event)))
        } catch {
          try { unsubscribe() } catch {}
        }
      })

      // 3. Keep-alive ping every 25s. Prevents proxies (incl. Caddy) from
      //    closing the connection after their idle timeout.
      const keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: keep-alive ${Date.now()}\n\n`))
        } catch {}
      }, 25000)

      // 4. Cleanup when the client disconnects (cancel signal fires).
      const onAbort = () => {
        clearInterval(keepAlive)
        try { unsubscribe() } catch {}
        try { controller.close() } catch {}
      }
      req.signal.addEventListener("abort", onAbort, { once: true })
    },
    cancel() {
      // The ReadableStream itself was cancelled (client closed the response).
      // The abort handler above will fire too via req.signal, but be defensive.
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
