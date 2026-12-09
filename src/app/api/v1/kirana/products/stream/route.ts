import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyToken } from "@/lib/auth"

// ─── GET /api/v1/kirana/products/stream?token=<JWT> ─────────────────────────
// Server-Sent Events (SSE) endpoint that pushes live inventory stats for the
// kirana dashboard. Every 10s, sends:
//   data: {"productCount": N, "lowStockCount": M, "timestamp": "..."}
//
// Why SSE over WebSocket for this:
//   - One-way server→client (the dashboard just needs stats pushed to it).
//   - EventSource auto-reconnects natively (no client reconnect logic needed).
//   - No mini-service / extra port required — runs inside Next.js.
//
// Auth: EventSource can't send custom headers, so the JWT is passed in the
// URL query (`?token=`). We validate via the same `verifyToken` used by the
// cookie/Bearer auth path.

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const STREAM_INTERVAL_MS = 10_000

interface StreamPayload {
  productCount: number
  lowStockCount: number
  timestamp: string
}

async function computeStats(tenantId: string): Promise<StreamPayload> {
  // Active product count.
  const productCount = await db.inventoryItem.count({
    where: { tenantId, isActive: true },
  })
  // Low-stock count: items at or below their reorderLevel (only active items).
  // SQLite doesn't let Prisma compare two columns directly, so we pull the
  // candidates + filter in JS. For a typical kirana (~500-2000 SKUs) this is
  // cheap and avoids a raw SQL query.
  const candidates = await db.inventoryItem.findMany({
    where: { tenantId, isActive: true },
    select: { quantityInStock: true, reorderLevel: true },
  })
  const lowStockCount = candidates.filter(
    (p) => p.quantityInStock <= p.reorderLevel
  ).length

  return {
    productCount,
    lowStockCount,
    timestamp: new Date().toISOString(),
  }
}

function sseEncode(payload: StreamPayload): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

export async function GET(req: NextRequest) {
  // 1. Auth: read token from query string.
  const token = req.nextUrl.searchParams.get("token")
  if (!token) {
    return new Response(JSON.stringify({ error: "Missing token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })
  }
  const payload = verifyToken(token)
  if (!payload) {
    return new Response(JSON.stringify({ error: "Invalid or expired token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })
  }
  const tenantId = payload.tenantId

  // 2. Sanity check: tenant exists + active. If not, 401.
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, status: true },
  })
  if (!tenant || tenant.status !== "active") {
    return new Response(JSON.stringify({ error: "Tenant not active" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })
  }

  // 3. Build the SSE stream. We use a ReadableStream + a per-connection
  // interval. The interval ticks every STREAM_INTERVAL_MS, queries the DB,
  // and enqueues an SSE-formatted event. On cancel (client disconnect),
  // clearInterval is called + the stream closes.
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder()

      const send = async () => {
        try {
          const stats = await computeStats(tenantId)
          controller.enqueue(encoder.encode(sseEncode(stats)))
        } catch (err) {
          // Log + send an error event so the client knows the stream is
          // unhealthy — but DON'T close the stream (the next tick may
          // succeed once the DB recovers).
          console.error("[kirana-products-stream] tick failed:", err)
          const errorPayload = {
            error: "internal_error",
            timestamp: new Date().toISOString(),
          }
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(errorPayload)}\n\n`)
            )
          } catch {
            /* controller already closed — give up */
          }
        }
      }

      // Send an immediate event on connect so the client doesn't stare at a
      // blank badge for the first 10s.
      await send()

      const interval = setInterval(send, STREAM_INTERVAL_MS)

      // The cancel hook is called when the client disconnects (EventSource
      // close, page unload, network drop).
      return () => {
        clearInterval(interval)
        try {
          controller.close()
        } catch {
          /* already closed — fine */
        }
      }
    },
    cancel() {
      // Browser closed the connection — the start() return cleanup will run.
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Disable proxy buffering (nginx/Caddy) so events flush immediately.
      "X-Accel-Buffering": "no",
    },
  })
}
