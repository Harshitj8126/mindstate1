"use client"

// ─────────────────────────────────────────────────────────────────────────────
// LiveDeliveryMap — Leaflet map showing pickup (store), drop (customer),
// and the live rider position with animated movement + ETA badges.
// Used in the Kirana Deliveries sub-view AND the customer-facing live tracker.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"

// Fix Leaflet default marker icons (broken in bundlers)
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
})

const storeIcon = L.divIcon({
  html: '<div style="font-size:28px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3));">🏪</div>',
  iconSize: [36, 36],
  iconAnchor: [18, 18],
  className: "",
})

const riderIcon = L.divIcon({
  html: '<div style="font-size:28px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3));">🛵</div>',
  iconSize: [36, 36],
  iconAnchor: [18, 18],
  className: "",
})

const customerIcon = L.divIcon({
  html: '<div style="font-size:28px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3));">🏠</div>',
  iconSize: [36, 36],
  iconAnchor: [18, 18],
  className: "",
})

export interface LiveDeliveryMapProps {
  pickupLat: number
  pickupLng: number
  pickupAddress?: string
  pickupLabel?: string
  dropLat: number
  dropLng: number
  dropAddress?: string
  riderLat?: number | null
  riderLng?: number | null
  riderName?: string | null
  status?: string
  pickupEta?: number
  dropEta?: number
  height?: string
}

export function LiveDeliveryMap({
  pickupLat, pickupLng, pickupAddress, pickupLabel = "Store (Pickup)",
  dropLat, dropLng, dropAddress,
  riderLat, riderLng, riderName, status = "created",
  pickupEta = 0, dropEta = 0,
  height = "420px",
}: LiveDeliveryMapProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const riderMarkerRef = useRef<L.Marker | null>(null)
  const pickupMarkerRef = useRef<L.Marker | null>(null)
  const dropMarkerRef = useRef<L.Marker | null>(null)
  const routeLineRef = useRef<L.Polyline | null>(null)
  const pickupRouteRef = useRef<L.Polyline | null>(null)

  // Initialize map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const map = L.map(containerRef.current, {
      center: [pickupLat, pickupLng],
      zoom: 13,
      zoomControl: true,
      scrollWheelZoom: true,
    })

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map)

    mapRef.current = map

    // Initial fit
    const bounds = L.latLngBounds([[pickupLat, pickupLng], [dropLat, dropLng]])
    if (riderLat && riderLng) bounds.extend([riderLat, riderLng])
    map.fitBounds(bounds, { padding: [60, 60] })

    return () => {
      map.remove()
      mapRef.current = null
      riderMarkerRef.current = null
      pickupMarkerRef.current = null
      dropMarkerRef.current = null
      routeLineRef.current = null
      pickupRouteRef.current = null
    }
  }, [])

  // Add/update markers + route lines
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    // Pickup marker (store)
    if (!pickupMarkerRef.current) {
      pickupMarkerRef.current = L.marker([pickupLat, pickupLng], { icon: storeIcon })
        .addTo(map)
        .bindPopup(`<strong>🏪 ${pickupLabel}</strong><br/>${pickupAddress || ""}`)
    } else {
      pickupMarkerRef.current.setLatLng([pickupLat, pickupLng])
    }

    // Drop marker (customer)
    if (!dropMarkerRef.current) {
      dropMarkerRef.current = L.marker([dropLat, dropLng], { icon: customerIcon })
        .addTo(map)
        .bindPopup(`<strong>🏠 Delivery Address</strong><br/>${dropAddress || ""}`)
    } else {
      dropMarkerRef.current.setLatLng([dropLat, dropLng])
    }

    // Pickup route line (rider → store), shown during pickup leg
    if (pickupRouteRef.current) {
      pickupRouteRef.current.remove()
      pickupRouteRef.current = null
    }
    // Main route line (store → customer)
    if (routeLineRef.current) {
      routeLineRef.current.remove()
      routeLineRef.current = null
    }

    // Rider marker
    if (riderLat != null && riderLng != null) {
      if (!riderMarkerRef.current) {
        riderMarkerRef.current = L.marker([riderLat, riderLng], { icon: riderIcon }).addTo(map)
      } else {
        // Animate the move (Leaflet doesn't have built-in, but setLatLng is instant — good enough at 5s tick)
        riderMarkerRef.current.setLatLng([riderLat, riderLng])
      }
      const popupContent =
        `<strong>🛵 ${riderName || "Rider"}</strong><br/>` +
        `Status: ${status.replace(/_/g, " ").toUpperCase()}<br/>` +
        `${status === "assigned" || status === "created"
          ? `Reaching store in <strong>${pickupEta} min</strong>`
          : status === "picked_up" || status === "en_route"
          ? `Reaching customer in <strong>${dropEta} min</strong>`
          : "Delivered ✅"}`
      riderMarkerRef.current.bindPopup(popupContent)

      // Draw the route line based on leg
      if (status === "created" || status === "assigned") {
        // Leg 1: rider → store (dashed amber)
        pickupRouteRef.current = L.polyline(
          [[riderLat, riderLng], [pickupLat, pickupLng]],
          { color: "#f59e0b", weight: 4, dashArray: "6,8", opacity: 0.85 }
        ).addTo(map)
        // Also draw faint preview of the drop leg
        routeLineRef.current = L.polyline(
          [[pickupLat, pickupLng], [dropLat, dropLng]],
          { color: "#10b981", weight: 2, dashArray: "2,10", opacity: 0.4 }
        ).addTo(map)
      } else if (status === "picked_up" || status === "en_route") {
        // Leg 2: rider → customer (solid green)
        routeLineRef.current = L.polyline(
          [[riderLat, riderLng], [dropLat, dropLng]],
          { color: "#10b981", weight: 4, opacity: 0.9 }
        ).addTo(map)
      } else if (status === "delivered") {
        // Show completed route
        routeLineRef.current = L.polyline(
          [[pickupLat, pickupLng], [dropLat, dropLng]],
          { color: "#10b981", weight: 3, opacity: 0.5 }
        ).addTo(map)
      }

      // Fit bounds to include all 3 points
      const bounds = L.latLngBounds([
        [pickupLat, pickupLng],
        [dropLat, dropLng],
        [riderLat, riderLng],
      ])
      map.fitBounds(bounds, { padding: [60, 60], maxZoom: 15 })
    } else {
      // No rider yet — just show pickup → drop faint line
      routeLineRef.current = L.polyline(
        [[pickupLat, pickupLng], [dropLat, dropLng]],
        { color: "#3b82f6", weight: 3, dashArray: "6,8", opacity: 0.6 }
      ).addTo(map)
      const bounds = L.latLngBounds([[pickupLat, pickupLng], [dropLat, dropLng]])
      map.fitBounds(bounds, { padding: [60, 60] })
    }
  }, [riderLat, riderLng, status, pickupEta, dropEta])

  return (
    <div
      ref={containerRef}
      style={{ height, width: "100%", borderRadius: "12px", overflow: "hidden", position: "relative", zIndex: 0 }}
    />
  )
}
