// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — INBOX EVENT BUS (SSE substrate)
//
// Single-process, in-memory event bus for pushing inbox updates to connected
// EventSource clients. The SSE endpoint at /api/v1/inbox/stream subscribes a
// listener per connected client; the inbox-service emits events here whenever
// a message/note/label/assignment changes.
//
// This is GENUINE PUSH (not polling) — the EventSource connection stays open
// and the server writes events to it whenever the bus has data. When a
// teammate sends a reply, every other open inbox immediately sees the new
// message without polling.
//
// Multi-process / horizontal scaling would require a Redis pub/sub backplane
// (a Phase 2.x future concern — the SSE contract is unchanged so the swap is
// transparent to callers).
// ════════════════════════════════════════════════════════════════════════════

import type { IncomingMessage } from "http"

export type InboxEventType =
  | "new_message"
  | "conversation_update"
  | "order_placed"
  | "payment_received"
  | "low_stock"
  | "image_resolved"

export interface InboxEvent {
  type: InboxEventType
  conversationId: string
  message?: {
    id: string
    role: string
    content: string
    senderType: string
    senderUserId: string | null
    senderName: string | null
    deliveryStatus: string | null
    createdAt: string
  }
  update?: {
    subtype: string
    [key: string]: unknown
  }
}

type Listener = (event: InboxEvent) => void

// Map<tenantId, Set<listener>> — listeners are per-tenant so a teammate in
// tenant A doesn't receive tenant B's events.
const listenersByTenant = new Map<string, Set<Listener>>()

export function subscribeInboxEvents(tenantId: string, listener: Listener): () => void {
  let set = listenersByTenant.get(tenantId)
  if (!set) {
    set = new Set()
    listenersByTenant.set(tenantId, set)
  }
  set.add(listener)
  return () => {
    set!.delete(listener)
    if (set!.size === 0) listenersByTenant.delete(tenantId)
  }
}

export function emitInboxEvent(tenantId: string, event: InboxEvent): void {
  // ─── In-memory: notify local listeners ──────────────────────────────────
  const set = listenersByTenant.get(tenantId)
  if (set && set.size > 0) {
    // Copy to array first so a listener that unsubscribes during iteration
    // doesn't mutate the Set mid-loop.
    const listeners = Array.from(set)
    for (const l of listeners) {
      try {
        l(event)
      } catch (e) {
        console.error("[inbox-event-bus] listener error:", e)
      }
    }
  }

  // ─── Redis: publish to other processes (Phase 5) ────────────────────────
  // If REDIS_URL is set, also publish the event to Redis so other Node.js
  // instances can deliver it to their local listeners. Fire-and-forget.
  // NOTE: ioredis is dynamically imported ONLY when REDIS_URL is set.
  // Turbopack's static analysis still tries to resolve the import even in
  // dynamic import statements — so we use eval() to prevent static analysis.
  const redisUrl = process.env.REDIS_URL
  if (redisUrl) {
    try {
      // Use eval to prevent Turbopack from statically analyzing this import
      const dynamicImport = new Function("return import('ioredis')") as () => Promise<any>
      dynamicImport()
        .then((mod: any) => {
          const Redis = mod.default
          const redis = new Redis(redisUrl)
          redis.publish(`inbox:${tenantId}`, JSON.stringify(event)).catch(() => {})
          redis.disconnect()
        })
        .catch(() => {
          // ioredis not installed — in-memory only
        })
    } catch {
      // in-memory only
    }
  }
}

// Health introspection — used by the SSE endpoint to log connection counts.
export function getListenerCount(tenantId?: string): number {
  if (tenantId) return listenersByTenant.get(tenantId)?.size || 0
  let total = 0
  for (const set of listenersByTenant.values()) total += set.size
  return total
}

// Helper for the SSE endpoint — extract the JWT from the cookie on a raw
// Node request (Next.js Route Handlers can use this for ReadableStream init).
export function getCookieFromReq(req: IncomingMessage, name: string): string | null {
  const cookie = req.headers.cookie || ""
  const match = cookie.match(new RegExp(`${name}=([^;]+)`))
  return match ? match[1] : null
}
