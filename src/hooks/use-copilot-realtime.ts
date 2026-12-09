// src/hooks/use-copilot-realtime.ts
//
// Phase E4 — Socket.IO hook for the AI Copilot frontend bridge.
//
// Connects to the copilot-realtime mini-service (port 3006) and listens for:
//   - `copilot:navigate` — switches the dashboard tab + sets the pending
//     sub-tab/prefill so the target tab can pre-fill its form.
//   - `copilot:approval:new` — a new pending approval was created (refresh
//     the <CopilotApprovalCard>).
//   - `copilot:approval:resolved` — a pending approval was approved/rejected.
//
// Connection pattern (mirrors use-delivery-socket.ts):
//   io("/", { query: { XTransformPort: "3006" }, transports: ["polling","websocket"] })
//
// Used by:
//   - src/components/dashboard/dashboard-view.tsx (subscribes on mount)
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E4)

"use client"

import { useEffect, useState } from "react"
import { useAppStore, type DashboardTab } from "@/lib/store"

// Lazy-load socket.io-client only on the client side (Next.js SSR guard)
type Socket = any
let sharedSocket: Socket | null = null

async function getSocket(): Promise<Socket> {
  if (sharedSocket) return sharedSocket
  const { io } = await import("socket.io-client")
  sharedSocket = io("/", {
    path: "/",
    transports: ["polling", "websocket"],
    query: { XTransformPort: "3006" },
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  })
  return sharedSocket
}

/**
 * Subscribe to copilot realtime events for the given tenant.
 *
 * @param tenantId The tenant ID to subscribe to. Pass null/undefined to skip.
 * @returns { connected } — true when the socket is connected.
 */
export function useCopilotRealtime(tenantId: string | null | undefined): { connected: boolean } {
  const [connected, setConnected] = useState(false)
  const setDashboardTab = useAppStore((s) => s.setDashboardTab)
  const setCopilotPendingSubTab = useAppStore((s) => s.setCopilotPendingSubTab)
  const setCopilotPendingPrefill = useAppStore((s) => s.setCopilotPendingPrefill)

  useEffect(() => {
    if (!tenantId) return
    let socket: Socket | null = null
    let mounted = true

    getSocket().then((s) => {
      if (!mounted) return
      socket = s

      const onConnect = () => {
        setConnected(true)
        socket?.emit("subscribe:tenant", { tenantId })
      }
      const onDisconnect = () => setConnected(false)

      const onNavigate = (payload: { tab: DashboardTab; subTab?: string; prefill?: any }) => {
        if (!payload?.tab) return
        setDashboardTab(payload.tab)
        if (payload.subTab) {
          setCopilotPendingSubTab(payload.subTab)
        }
        if (payload.prefill) {
          setCopilotPendingPrefill(payload.prefill)
        }
      }

      const onApprovalEvent = (payload: any) => {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("copilot:approval:changed", { detail: payload }))
        }
      }

      socket.on("connect", onConnect)
      socket.on("disconnect", onDisconnect)
      socket.on("copilot:navigate", onNavigate)
      socket.on("copilot:approval:new", onApprovalEvent)
      socket.on("copilot:approval:resolved", onApprovalEvent)

      // If already connected (re-use), emit subscribe immediately
      if (socket.connected) onConnect()
    })

    return () => {
      mounted = false
      if (socket) {
        socket.off("connect")
        socket.off("disconnect")
        socket.off("copilot:navigate")
        socket.off("copilot:approval:new")
        socket.off("copilot:approval:resolved")
        socket.emit("unsubscribe:tenant", { tenantId })
      }
    }
  }, [tenantId, setDashboardTab, setCopilotPendingSubTab, setCopilotPendingPrefill])

  return { connected }
}
