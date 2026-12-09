// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — useOfflineQueue hook (offline outbox React binding)
// ─────────────────────────────────────────────────────────────────────────────
// React hook that wires the IndexedDB offline outbox (`kirana-offline-queue.ts`)
// into a component:
//   - Initialises the DB on mount.
//   - Starts the 10s auto-sync interval + online-event listener.
//   - Polls the pending order count every 5s for the UI badge.
//   - Shows a toast when orders are synced (success) or fail (error).
//   - Exposes `syncNow()` for a manual "Sync now" button.
//
// All IndexedDB work happens inside effects guarded by `typeof window` checks
// so this file is safe to import in SSR components — the actual DB code only
// runs after mount.

"use client"

import { useEffect, useRef, useState, useCallback } from "react"
import { toast } from "@/hooks/use-toast"
import {
  initOfflineDB,
  startAutoSync,
  syncPendingOrders,
  getOfflineOrderCount,
} from "@/lib/kirana-offline-queue"

export interface UseOfflineQueueResult {
  /** Number of orders waiting in the offline queue (refreshed every 5s). */
  pendingCount: number
  /** Whether the browser reports an active network connection. */
  isOnline: boolean
  /** True while a manual sync is running. */
  isSyncing: boolean
  /** Trigger an immediate sync (e.g. from a "Sync now" button). */
  syncNow: () => Promise<void>
}

/**
 * Initialise + auto-sync the offline outbox for the given tenant.
 *
 * @param tenantId  The current tenant id (used as a passthrough identifier
 *                  for multi-tenant browser sessions in the future).
 */
export function useOfflineQueue(tenantId: string | null | undefined): UseOfflineQueueResult {
  const [pendingCount, setPendingCount] = useState<number>(0)
  const [isOnline, setIsOnline] = useState<boolean>(true)
  const [isSyncing, setIsSyncing] = useState<boolean>(false)

  // Keep the latest tenantId in a ref so the auto-sync interval doesn't tear
  // down + rebuild when the parent re-renders with the same id.
  const tenantRef = useRef<string | null | undefined>(tenantId)
  useEffect(() => {
    tenantRef.current = tenantId
  }, [tenantId])

  // Initialise the DB on mount + start auto-sync. Cleanup on unmount.
  useEffect(() => {
    if (typeof window === "undefined") return
    let cancelled = false
    let cleanup: (() => void) | null = null

    ;(async () => {
      try {
        await initOfflineDB()
        if (cancelled) return
        // Start the 10s auto-sync + online listener.
        cleanup = startAutoSync(tenantRef.current ?? undefined, 10_000)
        // Initial count refresh.
        const count = await getOfflineOrderCount()
        if (!cancelled) setPendingCount(count)
      } catch (err) {
        console.error("[useOfflineQueue] init failed:", err)
      }
    })()

    return () => {
      cancelled = true
      if (cleanup) cleanup()
    }
  }, [])

  // Track online/offline at the window level + refresh count when state changes.
  useEffect(() => {
    if (typeof window === "undefined") return
    const update = () => setIsOnline(navigator.onLine)
    update() // initialise
    window.addEventListener("online", update)
    window.addEventListener("offline", update)
    return () => {
      window.removeEventListener("online", update)
      window.removeEventListener("offline", update)
    }
  }, [])

  // Poll the pending count every 5s so the UI badge stays fresh without
  // waiting for the 10s sync tick. This is cheap (one IndexedDB getAll).
  useEffect(() => {
    if (typeof window === "undefined") return
    let cancelled = false
    const interval = window.setInterval(async () => {
      try {
        const count = await getOfflineOrderCount()
        if (!cancelled) setPendingCount(count)
      } catch {
        /* ignore — DB may not be initialised yet */
      }
    }, 5_000)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [])

  // Manual sync (used by the "Sync now" button).
  const syncNow = useCallback(async () => {
    setIsSyncing(true)
    try {
      const result = await syncPendingOrders(tenantRef.current ?? undefined)
      const count = await getOfflineOrderCount()
      setPendingCount(count)
      if (result.synced > 0) {
        toast({
          title: "Orders synced",
          description: `${result.synced} offline order${result.synced === 1 ? "" : "s"} synced successfully.`,
        })
      }
      if (result.failed > 0) {
        toast({
          title: "Some orders failed to sync",
          description: `${result.failed} order${result.failed === 1 ? "" : "s"} failed after 5 retries. Review and retry manually.`,
          variant: "destructive",
        })
      }
      if (result.synced === 0 && result.failed === 0 && result.total === 0) {
        toast({ title: "No pending orders", description: "Queue is empty." })
      }
    } catch (err) {
      console.error("[useOfflineQueue] manual sync failed:", err)
      toast({
        title: "Sync failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      })
    } finally {
      setIsSyncing(false)
    }
  }, [])

  return { pendingCount, isOnline, isSyncing, syncNow }
}
