// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — useKiranaProductsStream hook (realtime inventory stats)
// ─────────────────────────────────────────────────────────────────────────────
// React hook that connects to the SSE endpoint at
//   /api/v1/kirana/products/stream?token=<JWT>
// and returns live `{ productCount, lowStockCount, lastUpdate, connected }`.
//
// Why SSE: see the route file. EventSource auto-reconnects natively (the
// browser retries with backoff on disconnect) — no client-side retry logic
// needed. We just need to:
//   1. Read the JWT from the ms_token cookie (we can't pass headers with
//      EventSource, so the SSE route accepts the token as a query param).
//   2. Open an EventSource with the URL.
//   3. Parse incoming events + update state.
//   4. Close the EventSource on unmount.
//
// If no JWT is found, the hook stays disconnected (no auth = nothing to stream).

"use client"

import { useEffect, useRef, useState } from "react"

export interface UseKiranaProductsStreamResult {
  /** Total active product count, as reported by the latest SSE event. */
  productCount: number | null
  /** Number of low-stock items, as reported by the latest SSE event. */
  lowStockCount: number | null
  /** ISO timestamp of the last successful event. */
  lastUpdate: string | null
  /** True while the EventSource is OPEN. */
  connected: boolean
}

/** Read the `ms_token` cookie value (the JWT used for all API routes). */
function readTokenCookie(): string | null {
  if (typeof document === "undefined") return null
  const match = document.cookie.match(/(?:^|;\s*)ms_token=([^;]+)/)
  return match ? decodeURIComponent(match[1]) : null
}

export function useKiranaProductsStream(
  _tenantId: string | null | undefined
): UseKiranaProductsStreamResult {
  const [productCount, setProductCount] = useState<number | null>(null)
  const [lowStockCount, setLowStockCount] = useState<number | null>(null)
  const [lastUpdate, setLastUpdate] = useState<string | null>(null)
  const [connected, setConnected] = useState<boolean>(false)

  // Keep the EventSource in a ref so we can close it on unmount.
  const sourceRef = useRef<EventSource | null>(null)

  useEffect(() => {
    if (typeof window === "undefined" || !("EventSource" in window)) {
      // SSR or unsupported browser — bail out silently.
      return
    }

    const token = readTokenCookie()
    if (!token) {
      // Not authenticated — no point opening the stream.
      setConnected(false)
      return
    }

    // Build the SSE URL. The token is in the query string per the route's
    // auth scheme (EventSource doesn't support custom headers).
    const url = `/api/v1/kirana/products/stream?token=${encodeURIComponent(token)}`
    const source = new EventSource(url)
    sourceRef.current = source

    source.onopen = () => setConnected(true)
    source.onerror = () => {
      // EventSource auto-reconnects after onerror. Mark disconnected while
      // it retries — the UI can show a "Reconnecting…" state.
      setConnected(false)
    }
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          productCount?: number
          lowStockCount?: number
          timestamp?: string
          error?: string
        }
        if (data.error) {
          // Server-side tick failure — keep the last known values, just
          // mark disconnected so the UI can flag the staleness.
          setConnected(false)
          return
        }
        if (typeof data.productCount === "number") {
          setProductCount(data.productCount)
        }
        if (typeof data.lowStockCount === "number") {
          setLowStockCount(data.lowStockCount)
        }
        if (data.timestamp) {
          setLastUpdate(data.timestamp)
        }
        setConnected(true)
      } catch (err) {
        console.error("[useKiranaProductsStream] failed to parse event:", err)
      }
    }

    return () => {
      source.close()
      sourceRef.current = null
      setConnected(false)
    }
  }, [])

  return { productCount, lowStockCount, lastUpdate, connected }
}
