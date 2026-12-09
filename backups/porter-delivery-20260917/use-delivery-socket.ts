// ─────────────────────────────────────────────────────────────────────────────
// useDeliverySocket — React hook for subscribing to live delivery updates via
// the delivery-realtime socket.io mini-service (port 3004).
// ─────────────────────────────────────────────────────────────────────────────

"use client"

import { useEffect, useState, useRef, useCallback } from "react"
import { io, Socket } from "socket.io-client"

export interface DeliveryUpdate {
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
  porterRequestedAt: string | null
  riderAssignedAt: string | null
  riderStartedAt: string | null
  pickedUpAt: string | null
  enRouteAt: string | null
  deliveredAt: string | null
  cancelledAt: string | null
  statusHistory: string
  createdAt: string
  updatedAt: string
}

let sharedSocket: Socket | null = null

function getSocket(): Socket {
  if (!sharedSocket) {
    sharedSocket = io("/", {
      path: "/",
      transports: ["polling", "websocket"],
      // The Caddy gateway forwards based on ?XTransformPort query param.
      // We add it on every emit/listen via the query string below.
      query: { XTransformPort: "3004" },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    })
  }
  return sharedSocket
}

/**
 * Subscribe to all delivery updates for a tenant. Returns the list of active
 * deliveries (initial fetch) + live updates.
 */
export function useTenantDeliveries(tenantId: string | undefined) {
  const [deliveries, setDeliveries] = useState<DeliveryUpdate[]>([])
  const [connected, setConnected] = useState(false)
  const socketRef = useRef<Socket | null>(null)

  useEffect(() => {
    if (!tenantId) return
    const socket = getSocket()
    socketRef.current = socket

    const onConnect = () => {
      setConnected(true)
      socket.emit("subscribe:tenant", { tenantId })
    }
    const onDisconnect = () => setConnected(false)
    const onList = (data: { deliveries: DeliveryUpdate[] }) => {
      setDeliveries(data.deliveries || [])
    }
    const onUpdate = (data: { delivery: DeliveryUpdate }) => {
      setDeliveries((prev) => {
        const idx = prev.findIndex((d) => d.id === data.delivery.id)
        if (idx === -1) {
          // New active delivery — prepend only if it's in an active state
          if (["created", "assigned", "picked_up", "en_route"].includes(data.delivery.status)) {
            return [data.delivery, ...prev]
          }
          return prev
        }
        const copy = [...prev]
        copy[idx] = data.delivery
        // If delivered/cancelled, drop from active list after a short delay
        if (data.delivery.status === "delivered" || data.delivery.status === "cancelled") {
          setTimeout(() => {
            setDeliveries((p) => p.filter((d) => d.id !== data.delivery.id))
          }, 8000)
        }
        return copy
      })
    }

    socket.on("connect", onConnect)
    socket.on("disconnect", onDisconnect)
    socket.on("delivery:list", onList)
    socket.on("delivery:update", onUpdate)

    if (socket.connected) {
      onConnect()
    }

    return () => {
      socket.off("connect", onConnect)
      socket.off("disconnect", onDisconnect)
      socket.off("delivery:list", onList)
      socket.off("delivery:update", onUpdate)
    }
  }, [tenantId])

  return { deliveries, connected }
}

/**
 * Subscribe to a single delivery's updates. Used by the customer-facing live
 * tracking widget.
 */
export function useDeliveryTracking(deliveryId: string | undefined) {
  const [delivery, setDelivery] = useState<DeliveryUpdate | null>(null)
  const [connected, setConnected] = useState(false)
  const socketRef = useRef<Socket | null>(null)

  useEffect(() => {
    if (!deliveryId) return
    const socket = getSocket()
    socketRef.current = socket

    const onConnect = () => {
      setConnected(true)
      socket.emit("subscribe:delivery", { deliveryId })
    }
    const onDisconnect = () => setConnected(false)
    const onUpdate = (data: { delivery: DeliveryUpdate }) => {
      if (data.delivery.id === deliveryId) {
        setDelivery(data.delivery)
      }
    }
    const onDelivered = (data: { deliveryId: string }) => {
      if (data.deliveryId === deliveryId) {
        // Force a final fetch
        fetch(`/api/v1/delivery/track?id=${deliveryId}`)
          .then((r) => r.json())
          .then((r) => r.delivery && setDelivery(r.delivery))
          .catch(() => {})
      }
    }

    socket.on("connect", onConnect)
    socket.on("disconnect", onDisconnect)
    socket.on("delivery:update", onUpdate)
    socket.on("delivery:delivered", onDelivered)

    if (socket.connected) {
      onConnect()
    }

    return () => {
      socket.off("connect", onConnect)
      socket.off("disconnect", onDisconnect)
      socket.off("delivery:update", onUpdate)
      socket.off("delivery:delivered", onDelivered)
      socket.emit("unsubscribe:delivery", { deliveryId })
    }
  }, [deliveryId])

  return { delivery, connected }
}
