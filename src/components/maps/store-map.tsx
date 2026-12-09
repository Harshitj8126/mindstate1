"use client"

import { useEffect, useRef, useState } from "react"
import L from "leaflet"
import "leaflet/dist/leaflet.css"
import { Package, Bike, Truck, IndianRupee, Clock, Phone } from "lucide-react"

// Fix Leaflet default marker icons (broken in bundlers)
delete (L.Icon.Default.prototype as any)._getIconUrl
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
})

const storeIcon = L.divIcon({ html: '<div style="font-size:24px;">🏪</div>', iconSize: [32, 32], iconAnchor: [16, 16], className: "" })
const riderIcon = L.divIcon({ html: '<div style="font-size:24px;">🛵</div>', iconSize: [32, 32], iconAnchor: [16, 16], className: "" })
const customerIcon = L.divIcon({ html: '<div style="font-size:24px;">📍</div>', iconSize: [32, 32], iconAnchor: [16, 16], className: "" })

export interface StoreMarker {
  id: string; name: string; lat: number; lng: number; address?: string; phone?: string; upiVpa?: string; distanceM?: number
}
export interface DeliveryInfo {
  id: string; status: string; riderName?: string; riderPhone?: string; riderLat?: number; riderLng?: number;
  pickupLat: number; pickupLng: number; dropLat: number; dropLng: number; fare: number; eta: number; vehicleType: string; trackingUrl?: string
}

export function StoreMap({ stores = [], customerLat, customerLng, delivery, height = "400px", onStoreClick }: {
  stores?: StoreMarker[]; customerLat?: number; customerLng?: number; delivery?: DeliveryInfo | null; height?: string; onStoreClick?: (s: StoreMarker) => void
}) {
  const mapRef = useRef<L.Map | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(customerLat && customerLng ? { lat: customerLat, lng: customerLng } : null)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const cLat = userLocation?.lat || stores[0]?.lat || 19.0760
    const cLng = userLocation?.lng || stores[0]?.lng || 72.8777
    const map = L.map(containerRef.current, { center: [cLat, cLng], zoom: 13, zoomControl: true })
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "&copy; OpenStreetMap", maxZoom: 19 }).addTo(map)
    mapRef.current = map
    if (stores.length > 0) {
      const bounds = L.latLngBounds(stores.map(s => [s.lat, s.lng]))
      if (userLocation) bounds.extend([userLocation.lat, userLocation.lng])
      map.fitBounds(bounds, { padding: [50, 50] })
    }
    return () => { map.remove(); mapRef.current = null }
  }, [])

  useEffect(() => {
    if (customerLat && customerLng) { setUserLocation({ lat: customerLat, lng: customerLng }); return }
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition((pos) => {
      const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude }
      setUserLocation(loc)
      if (mapRef.current) {
        L.circleMarker([loc.lat, loc.lng], { radius: 8, fillColor: "#3b82f6", color: "#fff", weight: 2, fillOpacity: 1 }).addTo(mapRef.current)
      }
    }, () => {}, { enableHighAccuracy: true, timeout: 5000 })
  }, [customerLat, customerLng])

  useEffect(() => {
    if (!mapRef.current) return
    const map = mapRef.current
    map.eachLayer((layer) => { if (layer instanceof L.Marker && !(layer instanceof L.CircleMarker)) layer.remove() })

    for (const store of stores) {
      const m = L.marker([store.lat, store.lng], { icon: storeIcon }).addTo(map)
        .bindPopup(`<div style="min-width:180px;"><strong>${store.name}</strong><br/>${store.address ? `<span style="font-size:12px;color:#666;">${store.address}</span><br/>` : ""}${store.distanceM ? `<span style="font-size:12px;">📏 ${(store.distanceM/1000).toFixed(1)} km</span><br/>` : ""}${store.phone ? `<span style="font-size:12px;">📞 ${store.phone}</span>` : ""}</div>`)
      if (onStoreClick) m.on("click", () => onStoreClick(store))
    }
  }, [stores, onStoreClick])

  useEffect(() => {
    if (!mapRef.current || !delivery) return
    const map = mapRef.current
    L.marker([delivery.pickupLat, delivery.pickupLng], { icon: storeIcon }).addTo(map).bindPopup(`<strong>📦 Pickup</strong><br/>${delivery.status}`)
    L.marker([delivery.dropLat, delivery.dropLng], { icon: customerIcon }).addTo(map).bindPopup(`<strong>📍 Delivery</strong><br/>ETA: ${delivery.eta} min`)
    if (delivery.riderLat && delivery.riderLng) {
      L.marker([delivery.riderLat, delivery.riderLng], { icon: riderIcon }).addTo(map)
        .bindPopup(`<strong>🛵 ${delivery.riderName || "Rider"}</strong><br/>Status: ${delivery.status}<br/>ETA: ${delivery.eta} min`)
      L.polyline([[delivery.riderLat, delivery.riderLng], [delivery.dropLat, delivery.dropLng]], { color: "#10b981", weight: 3, dashArray: "5, 10" }).addTo(map)
    } else {
      L.polyline([[delivery.pickupLat, delivery.pickupLng], [delivery.dropLat, delivery.dropLng]], { color: "#3b82f6", weight: 3, dashArray: "5, 10" }).addTo(map)
    }
    const bounds = L.latLngBounds([[delivery.pickupLat, delivery.pickupLng], [delivery.dropLat, delivery.dropLng]])
    if (delivery.riderLat && delivery.riderLng) bounds.extend([delivery.riderLat, delivery.riderLng])
    map.fitBounds(bounds, { padding: [50, 50] })
  }, [delivery])

  return <div ref={containerRef} style={{ height, width: "100%", borderRadius: "12px", overflow: "hidden" }} className="z-0" />
}

export function DeliveryTrackingPanel({ delivery }: { delivery: DeliveryInfo | null }) {
  if (!delivery) return null
  const statusColors: Record<string, string> = {
    created: "bg-blue-100 text-blue-700", assigned: "bg-purple-100 text-purple-700",
    picked_up: "bg-amber-100 text-amber-700", en_route: "bg-green-100 text-green-700",
    delivered: "bg-green-600 text-white", cancelled: "bg-red-100 text-red-700",
  }
  const VehicleIcon = delivery.vehicleType === "tempo" ? Truck : Bike
  return (
    <div className="mt-3 p-4 rounded-xl border bg-white space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2"><Package className="w-5 h-5 text-muted-foreground" /><span className="font-semibold text-sm">Delivery Tracking</span></div>
        <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${statusColors[delivery.status] || "bg-gray-100"}`}>{delivery.status.replace(/_/g, " ").toUpperCase()}</span>
      </div>
      <div className="grid grid-cols-3 gap-3 text-center">
        <div className="p-2 rounded-lg bg-muted/30"><VehicleIcon className="w-4 h-4 mx-auto mb-1 text-muted-foreground" /><div className="text-xs text-muted-foreground">Vehicle</div><div className="text-sm font-medium">{delivery.vehicleType.replace(/_/g, " ")}</div></div>
        <div className="p-2 rounded-lg bg-muted/30"><IndianRupee className="w-4 h-4 mx-auto mb-1 text-muted-foreground" /><div className="text-xs text-muted-foreground">Fare</div><div className="text-sm font-medium">₹{delivery.fare}</div></div>
        <div className="p-2 rounded-lg bg-muted/30"><Clock className="w-4 h-4 mx-auto mb-1 text-muted-foreground" /><div className="text-xs text-muted-foreground">ETA</div><div className="text-sm font-medium">{delivery.eta} min</div></div>
      </div>
      {delivery.riderName && (
        <div className="flex items-center gap-2 p-2 rounded-lg bg-muted/20">
          <div className="w-8 h-8 rounded-full bg-green-500 flex items-center justify-center text-white text-sm font-bold">{delivery.riderName.charAt(0)}</div>
          <div className="flex-1"><div className="text-sm font-medium">{delivery.riderName}</div><div className="text-xs text-muted-foreground">Your delivery partner</div></div>
          {delivery.riderPhone && <a href={`tel:${delivery.riderPhone}`} className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center text-green-600 hover:bg-green-200 transition-colors"><Phone className="w-4 h-4" /></a>}
        </div>
      )}
      {delivery.trackingUrl && <a href={delivery.trackingUrl} target="_blank" rel="noopener noreferrer" className="block w-full text-center py-2 rounded-lg bg-blue-500 text-white text-sm font-medium hover:bg-blue-600 transition-colors">Track on Porter →</a>}
    </div>
  )
}
