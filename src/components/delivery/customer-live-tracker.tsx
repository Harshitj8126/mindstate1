"use client"

// ─────────────────────────────────────────────────────────────────────────────
// CustomerLiveTracker — the customer-facing "where is my order?" view.
// Shows a live map + status timeline + ETA + rider info.
// This component is what the ASSET app will embed. For now it's a standalone
// component rendered inside the kirana dashboard preview + used by /delivery/[id].
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react"
import { LiveDeliveryMap } from "@/components/maps/live-delivery-map"
import { useDeliveryTracking } from "@/hooks/use-delivery-socket"
import {
  Package, Bike, Truck, IndianRupee, Clock, Phone, MapPin, Home, Navigation,
  CheckCircle2, Circle, ExternalLink, Star,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

interface DeliveryData {
  id: string
  orderInvoiceNumber: string
  porterOrderId: string | null
  status: string
  vehicleType: string
  fare: number
  eta: number           // drop ETA (min)
  pickupEta: number     // pickup ETA (min)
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

const STATUS_FLOW = [
  { key: "created", label: "Order Placed", icon: Package, color: "text-blue-600" },
  { key: "assigned", label: "Rider Assigned", icon: Bike, color: "text-purple-600" },
  { key: "picked_up", label: "Picked Up From Store", icon: CheckCircle2, color: "text-amber-600" },
  { key: "en_route", label: "On The Way", icon: Truck, color: "text-green-600" },
  { key: "delivered", label: "Delivered", icon: Star, color: "text-emerald-700" },
]

function statusIndex(s: string): number {
  const i = STATUS_FLOW.findIndex((x) => x.key === s)
  return i === -1 ? 0 : i
}

export function CustomerLiveTracker({ deliveryId, token }: { deliveryId: string; token?: string }) {
  const [initial, setInitial] = useState<DeliveryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { delivery: liveDelivery, connected } = useDeliveryTracking(deliveryId)
  const delivery = liveDelivery || initial

  useEffect(() => {
    let mounted = true
    setLoading(true)
    fetch(`/api/v1/delivery/track?id=${deliveryId}`)
      .then((r) => r.json())
      .then((r) => {
        if (!mounted) return
        if (r.delivery) setInitial(r.delivery)
        else setError(r.error || "Delivery not found")
      })
      .catch((e) => setError(e.message))
      .finally(() => {
        if (mounted) setLoading(false)
      })
    return () => { mounted = false }
  }, [deliveryId])

  if (loading) {
    return (
      <Card className="w-full max-w-4xl mx-auto">
        <CardContent className="p-6 space-y-3">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-[400px] w-full rounded-xl" />
          <Skeleton className="h-20 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (error || !delivery) {
    return (
      <Card className="w-full max-w-4xl mx-auto">
        <CardContent className="p-8 text-center space-y-3">
          <Package className="w-12 h-12 mx-auto text-muted-foreground/40" />
          <div className="text-base font-medium">{error || "Delivery not found"}</div>
          <div className="text-sm text-muted-foreground">The delivery may have been removed or the link is invalid.</div>
        </CardContent>
      </Card>
    )
  }

  const currentStatusIdx = statusIndex(delivery.status)
  const isDelivered = delivery.status === "delivered"
  const isCancelled = delivery.status === "cancelled"

  return (
    <div className="w-full max-w-4xl mx-auto space-y-4">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className={cn(
              "flex items-center justify-center w-12 h-12 rounded-xl text-white",
              isDelivered ? "bg-emerald-600" : isCancelled ? "bg-red-500" : "bg-brand"
            )}>
              {isDelivered ? <CheckCircle2 className="w-6 h-6" /> : isCancelled ? <Circle className="w-6 h-6" /> : <Package className="w-6 h-6" />}
            </div>
            <div>
              <div className="font-semibold text-base">Order {delivery.orderInvoiceNumber}</div>
              <div className="text-sm text-muted-foreground">
                {isDelivered ? "Delivered ✅" : isCancelled ? "Cancelled" : "Live tracking active"}
                {!isDelivered && !isCancelled && (
                  <span className="ml-2 inline-flex items-center gap-1">
                    <span className={cn("inline-block w-2 h-2 rounded-full", connected ? "bg-green-500 animate-pulse" : "bg-amber-500")} />
                    {connected ? "Live" : "Reconnecting…"}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-white">
              <Bike className="w-3 h-3 mr-1" /> {delivery.vehicleType.replace(/_/g, " ")}
            </Badge>
            <Badge variant="outline" className="bg-white">
              <IndianRupee className="w-3 h-3 mr-1" /> {delivery.fare}
            </Badge>
            {delivery.trackingUrl && (
              <a href={delivery.trackingUrl} target="_blank" rel="noopener noreferrer">
                <Button size="sm" variant="outline">
                  <ExternalLink className="w-3 h-3 mr-1" /> Porter
                </Button>
              </a>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ETA banner (large, prominent) */}
      {!isDelivered && !isCancelled && (
        <Card className="border-2 border-brand/40 shadow-sm">
          <CardContent className="p-5">
            <div className="grid grid-cols-2 gap-4">
              <div className="text-center">
                <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Rider → Store</div>
                <div className="flex items-center justify-center gap-1.5">
                  <Clock className="w-5 h-5 text-amber-600" />
                  <span className="text-3xl font-bold text-amber-600">
                    {delivery.pickupEta}
                  </span>
                  <span className="text-sm text-muted-foreground">min</span>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {delivery.status === "created" || delivery.status === "assigned"
                    ? "Rider coming to pick up your order"
                    : "Picked up ✅"}
                </div>
              </div>
              <div className="text-center border-l">
                <div className="text-xs text-muted-foreground uppercase tracking-wide mb-1">Store → You</div>
                <div className="flex items-center justify-center gap-1.5">
                  <Clock className="w-5 h-5 text-green-600" />
                  <span className="text-3xl font-bold text-green-600">
                    {delivery.eta}
                  </span>
                  <span className="text-sm text-muted-foreground">min</span>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {delivery.status === "en_route" || delivery.status === "picked_up"
                    ? "On the way to you"
                    : "After pickup"}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Live map */}
      <Card>
        <CardContent className="p-0">
          <LiveDeliveryMap
            pickupLat={delivery.pickupLat}
            pickupLng={delivery.pickupLng}
            pickupAddress={delivery.pickupAddress}
            pickupLabel="Store"
            dropLat={delivery.dropLat}
            dropLng={delivery.dropLng}
            dropAddress={delivery.dropAddress}
            riderLat={delivery.riderLat}
            riderLng={delivery.riderLng}
            riderName={delivery.riderName}
            status={delivery.status}
            pickupEta={delivery.pickupEta}
            dropEta={delivery.eta}
            height="420px"
          />
        </CardContent>
      </Card>

      {/* Rider info */}
      {delivery.riderName && !isDelivered && !isCancelled && (
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-green-500 flex items-center justify-center text-white font-bold text-lg">
              {delivery.riderName.charAt(0)}
            </div>
            <div className="flex-1">
              <div className="font-medium text-sm">{delivery.riderName}</div>
              <div className="text-xs text-muted-foreground">Your delivery partner · {delivery.vehicleType.replace(/_/g, " ")}</div>
            </div>
            {delivery.riderPhone && (
              <a href={`tel:${delivery.riderPhone}`}>
                <Button size="sm" variant="outline" className="bg-green-50 border-green-200 hover:bg-green-100">
                  <Phone className="w-3.5 h-3.5 mr-1 text-green-600" /> Call
                </Button>
              </a>
            )}
          </CardContent>
        </Card>
      )}

      {/* Status timeline */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Navigation className="w-4 h-4 text-brand" /> Status Timeline
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <ol className="relative space-y-5">
            {STATUS_FLOW.map((stage, idx) => {
              const Icon = stage.icon
              const done = idx <= currentStatusIdx
              const isCurrent = idx === currentStatusIdx && !isDelivered && !isCancelled
              const isPast = idx < currentStatusIdx || isDelivered
              return (
                <li key={stage.key} className="flex gap-3 items-start">
                  <div className={cn(
                    "flex items-center justify-center w-9 h-9 rounded-full shrink-0 border-2 transition-colors",
                    isPast ? "bg-emerald-500 border-emerald-500 text-white" :
                    isCurrent ? "bg-brand border-brand text-brand-foreground animate-pulse" :
                    "bg-muted border-muted-foreground/30 text-muted-foreground"
                  )}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="flex-1 pt-1">
                    <div className={cn("text-sm font-medium", done ? "text-foreground" : "text-muted-foreground")}>
                      {stage.label}
                    </div>
                    {(() => {
                      const ts = (delivery as any)[`${stage.key === "created" ? "porterRequested" : stage.key === "assigned" ? "riderAssigned" : stage.key === "picked_up" ? "pickedUp" : stage.key === "en_route" ? "enRoute" : "delivered"}At`]
                      if (ts && done) {
                        return (
                          <div className="text-xs text-muted-foreground">
                            {new Date(ts).toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })}
                          </div>
                        )
                      }
                      if (isCurrent) {
                        return (
                          <div className="text-xs text-brand font-medium">
                            {stage.key === "assigned" || stage.key === "created"
                              ? `Reaching store in ${delivery.pickupEta} min`
                              : stage.key === "picked_up" || stage.key === "en_route"
                              ? `Reaching you in ${delivery.eta} min`
                              : ""}
                          </div>
                        )
                      }
                      return <div className="text-xs text-muted-foreground/50">Pending</div>
                    })()}
                  </div>
                </li>
              )
            })}
          </ol>
        </CardContent>
      </Card>

      {/* Addresses */}
      <div className="grid sm:grid-cols-2 gap-3">
        <Card>
          <CardContent className="p-4 flex gap-3 items-start">
            <MapPin className="w-5 h-5 text-brand shrink-0 mt-0.5" />
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Pickup From</div>
              <div className="text-sm font-medium">{delivery.pickupAddress}</div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex gap-3 items-start">
            <Home className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Deliver To</div>
              <div className="text-sm font-medium">{delivery.dropAddress}</div>
              {delivery.customerName && (
                <div className="text-xs text-muted-foreground mt-0.5">{delivery.customerName}</div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
