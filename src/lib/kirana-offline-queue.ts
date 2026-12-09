// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Offline outbox (IndexedDB client-side queue + retry)
// ─────────────────────────────────────────────────────────────────────────────
// Client-side offline-first order queue. When the kirana owner's internet
// drops mid-sale (a daily reality in tier-3 towns), `saveOrderOffline` stashes
// the sale in IndexedDB. The queue is drained by `syncPendingOrders`, which
// POSTs each pending order to /api/v1/kirana/sales with the order's
// `externalId` (idempotency key) — so a network blip / double-click /
// replay never double-charges the customer.
//
// Each pending order's lifecycle:
//   pending  → synced (success → removed from queue)
//            → failed   (after 5 failed retries — kept for forensic review)
//
// `startAutoSync` polls every 10s. The browser's `online` event triggers an
// immediate sync. The hook (`useOfflineQueue`) exposes the pending count for
// a UI badge ("3 orders queued — will sync when online").
//
// Browser-only module — guard with typeof window checks where needed. The
// hook layer (use-offline-queue.ts) ensures this only runs in the browser.

import { openDB, type IDBPDatabase } from "idb"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface PendingOrderRow {
  /** UUID generated at queue time — also used as the sale's `externalId`. */
  id: string
  /** The POST body to send to /api/v1/kirana/sales. */
  orderData: Record<string, unknown>
  status: "pending" | "synced" | "failed"
  createdAt: Date
  syncedAt?: Date
  retryCount: number
  lastError: string | null
}

export interface SyncResult {
  total: number
  synced: number
  failed: number
  kept: number
}

const DB_NAME = "mindstack-kirana"
const DB_VERSION = 1
const STORE_NAME = "pendingOrders"

const MAX_RETRIES = 5
const SYNC_ENDPOINT = "/api/v1/kirana/sales"

let dbPromise: Promise<IDBPDatabase> | null = null

// ─── initOfflineDB ───────────────────────────────────────────────────────────
/**
 * Open (or create) the IndexedDB database "mindstack-kirana" with a single
 * object store "pendingOrders" keyed by `id` (no autoIncrement — we supply
 * crypto.randomUUID()). Two indexes are created:
 *   - "createdAt"  → for chronological listing
 *   - "status"     → for filtering pending / synced / failed
 *
 * Safe to call multiple times — the underlying `openDB` is memoised.
 */
export async function initOfflineDB(): Promise<IDBPDatabase> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    throw new Error("initOfflineDB: IndexedDB is only available in the browser")
  }
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id" })
          store.createIndex("createdAt", "createdAt")
          store.createIndex("status", "status")
        }
      },
    })
  }
  return dbPromise
}

// ─── saveOrderOffline ────────────────────────────────────────────────────────
/**
 * Stash an order in the offline queue. The order's `externalId` (idempotency
 * key) is forced to the queue row's `id` so a successful sync on a previous
 * attempt + a duplicate replay both resolve to the same OrderEvent server-side.
 *
 * @param orderData  The POST body for /api/v1/kirana/sales. The `externalId`
 *                   field is overwritten with the queue row id.
 * @returns the queued row (with its generated id).
 */
export async function saveOrderOffline(
  orderData: Record<string, unknown>
): Promise<PendingOrderRow> {
  const db = await initOfflineDB()
  const id = (typeof crypto !== "undefined" && "randomUUID" in crypto)
    ? crypto.randomUUID()
    : `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

  // Force the externalId so server-side idempotency dedupes replays.
  const enrichedOrderData = { ...orderData, externalId: id }

  const row: PendingOrderRow = {
    id,
    orderData: enrichedOrderData,
    status: "pending",
    createdAt: new Date(),
    retryCount: 0,
    lastError: null,
  }
  await db.put(STORE_NAME, row)
  return row
}

// ─── getPendingOrders ────────────────────────────────────────────────────────
/**
 * Return all pending (status="pending") orders, oldest-first.
 * Optionally include failed orders via `includeFailed`.
 */
export async function getPendingOrders(
  includeFailed = false
): Promise<PendingOrderRow[]> {
  const db = await initOfflineDB()
  const all = (await db.getAll(STORE_NAME)) as PendingOrderRow[]
  const filtered = all.filter((r) =>
    r.status === "pending" || (includeFailed && r.status === "failed")
  )
  filtered.sort(
    (a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  )
  return filtered
}

// ─── getOfflineOrderCount ────────────────────────────────────────────────────
/** Return the count of pending orders — used by the UI badge. */
export async function getOfflineOrderCount(): Promise<number> {
  const db = await initOfflineDB()
  const all = (await db.getAll(STORE_NAME)) as PendingOrderRow[]
  return all.filter((r) => r.status === "pending").length
}

// ─── syncPendingOrders ───────────────────────────────────────────────────────
/**
 * Drain the queue. For each pending order:
 *   - POST to /api/v1/kirana/sales with the order's body (already includes
 *     externalId for idempotency).
 *   - On 2xx: mark row as "synced", set syncedAt, then delete from the queue
 *     (we don't keep successful rows around — they bloat the DB).
 *   - On non-2xx: increment retryCount, capture the error message. If
 *     retryCount >= MAX_RETRIES, mark as "failed" (kept for review). Else
 *     keep as "pending" for the next sync cycle.
 *
 * @param tenantId  Unused by the network call (the JWT in the cookie carries
 *                  tenant identity) but accepted for API symmetry + future
 *                  multi-tenant browser sessions.
 * @returns counts: { total, synced, failed, kept }
 */
export async function syncPendingOrders(
  _tenantId?: string
): Promise<SyncResult> {
  const db = await initOfflineDB()
  const pending = await getPendingOrders(false)

  let synced = 0
  let failed = 0
  let kept = 0

  for (const row of pending) {
    try {
      const res = await fetch(SYNC_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(row.orderData),
      })

      if (res.status >= 200 && res.status < 300) {
        // Success — drop the row from the queue. The server's idempotency
        // guard (externalId lookup) means we can safely delete; a future
        // replay of the same externalId just returns the existing order.
        await db.delete(STORE_NAME, row.id)
        synced++
        continue
      }

      // Non-2xx — capture the error message.
      let errMsg = `HTTP ${res.status}`
      try {
        const body = await res.json()
        if (body?.error) errMsg = `${errMsg}: ${body.error}`
      } catch {
        /* body wasn't JSON — keep the bare status code */
      }

      // 4xx (validation / auth) failures are non-retriable. Move to failed.
      const isClientError = res.status >= 400 && res.status < 500
      const newRetryCount = row.retryCount + 1
      const shouldFail = isClientError || newRetryCount >= MAX_RETRIES

      await db.put(STORE_NAME, {
        ...row,
        retryCount: newRetryCount,
        lastError: errMsg,
        status: shouldFail ? "failed" : "pending",
      } as PendingOrderRow)

      if (shouldFail) failed++
      else kept++
    } catch (err) {
      // Network failure (offline, DNS, etc.) — keep in queue for next cycle.
      const newRetryCount = row.retryCount + 1
      const errMsg = err instanceof Error ? err.message : String(err)
      const shouldFail = newRetryCount >= MAX_RETRIES
      await db.put(STORE_NAME, {
        ...row,
        retryCount: newRetryCount,
        lastError: errMsg,
        status: shouldFail ? "failed" : "pending",
      } as PendingOrderRow)
      if (shouldFail) failed++
      else kept++
    }
  }

  return { total: pending.length, synced, failed, kept }
}

// ─── startAutoSync ───────────────────────────────────────────────────────────
/**
 * Set up an interval that calls `syncPendingOrders` every `intervalMs`
 * (default 10s). Also listens for the browser `online` event and triggers an
 * immediate sync when the network is restored (so the queue drains within
 * seconds of reconnect, not on the next interval tick).
 *
 * @returns a cleanup function that clears the interval + removes the
 *          online listener. Call this on React unmount or route change.
 */
export function startAutoSync(
  tenantId: string | undefined,
  intervalMs = 10_000
): () => void {
  let cancelled = false

  const tick = () => {
    if (cancelled) return
    // Never throw — the interval must survive sync errors.
    syncPendingOrders(tenantId).catch((err) => {
      console.error("[offline-queue] auto-sync tick failed:", err)
    })
  }

  const intervalHandle = typeof window !== "undefined"
    ? window.setInterval(tick, intervalMs)
    : null

  const onOnline = () => {
    if (cancelled) return
    // Drain immediately on reconnect — don't wait for the next tick.
    tick()
  }

  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline)
  }

  return () => {
    cancelled = true
    if (intervalHandle !== null && typeof window !== "undefined") {
      window.clearInterval(intervalHandle)
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", onOnline)
    }
  }
}

// ─── clearFailedOrders ───────────────────────────────────────────────────────
/** Remove all failed orders from the queue (admin / "discard stuck orders"). */
export async function clearFailedOrders(): Promise<number> {
  const db = await initOfflineDB()
  const failed = (await db.getAllFromIndex(STORE_NAME, "status", "failed")) as PendingOrderRow[]
  for (const row of failed) {
    await db.delete(STORE_NAME, row.id)
  }
  return failed.length
}

// ─── retryFailedOrder ────────────────────────────────────────────────────────
/** Move a single failed order back to "pending" + reset retryCount. */
export async function retryFailedOrder(id: string): Promise<void> {
  const db = await initOfflineDB()
  const row = (await db.get(STORE_NAME, id)) as PendingOrderRow | undefined
  if (!row) throw new Error(`Order ${id} not found in queue`)
  await db.put(STORE_NAME, {
    ...row,
    status: "pending",
    retryCount: 0,
    lastError: null,
  } as PendingOrderRow)
}
