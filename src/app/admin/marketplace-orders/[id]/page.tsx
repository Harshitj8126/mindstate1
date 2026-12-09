"use client"

import { useEffect, useState, useCallback } from "react"
import { useRouter, useParams } from "next/navigation"
import { Loader2, ArrowLeft, Ban, ShoppingCart } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { toast } from "sonner"

function fmtINR(paise: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100)
}

function stateColor(state: string): "default" | "secondary" | "destructive" | "outline" {
  if (state.startsWith("cancelled")) return "destructive"
  if (state === "completed") return "secondary"
  if (state === "delivered" || state === "out_for_delivery") return "default"
  return "outline"
}

function payColor(state: string): "default" | "secondary" | "destructive" | "outline" {
  if (state === "captured" || state === "cod_collected") return "default"
  if (state === "failed" || state === "cod_failed") return "destructive"
  if (state === "refunded" || state === "partially_refunded") return "secondary"
  return "outline"
}

export default function AdminMarketplaceOrderDetailPage() {
  const router = useRouter()
  const params = useParams<{ id: string }>()
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null
  const [order, setOrder] = useState<any>(null)
  const [history, setHistory] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showForceCancel, setShowForceCancel] = useState(false)
  const [cancelReason, setCancelReason] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/v1/admin/marketplace-orders/${params.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to load")
      setOrder(data.order)
      setHistory(data.history || [])
    } catch (e: any) {
      toast.error(e.message || "Failed to load order")
    } finally {
      setLoading(false)
    }
  }, [token, params.id])

  useEffect(() => { load() }, [load])

  const handleForceCancel = async () => {
    try {
      const res = await fetch(`/api/v1/admin/marketplace-orders/${params.id}/force-cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason || "Admin force-cancel" }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed")
      toast.success("Order force-cancelled")
      setShowForceCancel(false)
      setCancelReason("")
      load()
    } catch (e: any) {
      toast.error(e.message || "Failed to force-cancel")
    }
  }

  if (loading) return <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin" /></div>
  if (!order) return <div className="p-12 text-center text-muted-foreground">Order not found</div>

  const customer = (() => { try { return JSON.parse(order.customerSnapshotJson) } catch { return {} } })()
  const items = (() => { try { return JSON.parse(order.itemsSnapshotJson) } catch { return [] } })()
  const delivery = (() => { try { return JSON.parse(order.deliverySnapshotJson || "null") } catch { return null } })()

  // Group history by track for the three-track timeline.
  const tracks: Record<string, any[]> = { order: [], payment: [], fulfillment: [] }
  for (const h of history) {
    if (!tracks[h.track]) tracks[h.track] = []
    tracks[h.track].push(h)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" onClick={() => router.push("/admin/marketplace-orders")}>
            <ArrowLeft className="w-4 h-4 mr-2" /> Back
          </Button>
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <ShoppingCart className="w-6 h-6" /> {order.orderNumber}
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              Tenant: {order.tenant?.name || "—"} · Placed: {new Date(order.placedAt).toLocaleString()}
            </p>
          </div>
        </div>
        {!order.orderState.startsWith("cancelled") && (
          <Button variant="destructive" onClick={() => setShowForceCancel(true)}>
            <Ban className="w-4 h-4 mr-2" /> Force Cancel
          </Button>
        )}
      </div>

      {/* Status badges */}
      <div className="flex flex-wrap gap-2">
        <Badge variant={stateColor(order.orderState)}>Order: {order.orderState.replace(/_/g, " ")}</Badge>
        <Badge variant={payColor(order.paymentStatus)}>Payment: {order.paymentStatus.replace(/_/g, " ")}</Badge>
        <Badge variant="outline">Fulfillment: {order.fulfillmentStatus.replace(/_/g, " ")}</Badge>
        <Badge variant="secondary">Grand Total: {fmtINR(order.grandTotalPaise)}</Badge>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Customer snapshot */}
        <Card>
          <CardHeader><CardTitle className="text-sm">Customer</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div><span className="text-muted-foreground">Name:</span> {customer.name || "—"}</div>
            <div><span className="text-muted-foreground">Phone:</span> {customer.phone || "—"}</div>
            <div><span className="text-muted-foreground">Email:</span> {customer.email || "—"}</div>
            <div><span className="text-muted-foreground">City:</span> {customer.city || "—"}</div>
            {customer.address && (
              <div className="pt-2 border-t mt-2">
                <div className="text-muted-foreground text-xs mb-1">Delivery Address:</div>
                <div className="text-xs space-y-0.5">
                  <div>{customer.address.line1 || ""}</div>
                  {customer.address.line2 && <div>{customer.address.line2}</div>}
                  <div>{[customer.address.city, customer.address.state, customer.address.pincode].filter(Boolean).join(", ")}</div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Items snapshot */}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle className="text-sm">Items ({items.length})</CardTitle></CardHeader>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left p-3 font-medium">Item</th>
                  <th className="text-right p-3 font-medium">Qty</th>
                  <th className="text-right p-3 font-medium">Unit Price</th>
                  <th className="text-right p-3 font-medium">Line Total</th>
                  <th className="text-left p-3 font-medium">GST</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it: any, i: number) => (
                  <tr key={i} className="border-b">
                    <td className="p-3">
                      <div className="font-medium">{it.title}</div>
                      {it.variantName && <div className="text-xs text-muted-foreground">{it.variantName}</div>}
                    </td>
                    <td className="p-3 text-right">{it.quantity}</td>
                    <td className="p-3 text-right">{fmtINR(it.unitPrice)}</td>
                    <td className="p-3 text-right font-medium">{fmtINR(it.lineTotal)}</td>
                    <td className="p-3">{it.gstRate}%</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 bg-muted/30">
                  <td colSpan={3} className="p-3 text-right font-medium">Grand Total</td>
                  <td className="p-3 text-right font-bold">{fmtINR(order.grandTotalPaise)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </CardContent>
        </Card>

        {/* Delivery snapshot */}
        {delivery && (
          <Card>
            <CardHeader><CardTitle className="text-sm">Delivery</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              <div><span className="text-muted-foreground">Mode:</span> {delivery.mode?.replace(/_/g, " ") || "—"}</div>
              <div><span className="text-muted-foreground">Charge:</span> {fmtINR(order.deliveryChargePaise)}</div>
              <div><span className="text-muted-foreground">Platform Fee:</span> {fmtINR(order.platformFeePaise)}</div>
            </CardContent>
          </Card>
        )}

        {/* Payment details */}
        <Card>
          <CardHeader><CardTitle className="text-sm">Payment</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            <div><span className="text-muted-foreground">Method:</span> {order.paymentMethod || "—"}</div>
            <div><span className="text-muted-foreground">Gateway:</span> {order.paymentGateway || "—"}</div>
            {order.razorpayOrderId && <div className="text-xs"><span className="text-muted-foreground">RZP Order:</span> {order.razorpayOrderId}</div>}
            {order.razorpayPaymentId && <div className="text-xs"><span className="text-muted-foreground">RZP Payment:</span> {order.razorpayPaymentId}</div>}
            {order.cancelledAt && <div className="text-xs text-red-600"><span className="text-muted-foreground">Cancelled:</span> {new Date(order.cancelledAt).toLocaleString()}</div>}
            {order.cancelReason && <div className="text-xs text-red-600"><span className="text-muted-foreground">Reason:</span> {order.cancelReason}</div>}
          </CardContent>
        </Card>

        {/* Three-track status timeline */}
        <Card className="lg:col-span-3">
          <CardHeader><CardTitle className="text-sm">Status Timeline (3 tracks)</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {(["order", "payment", "fulfillment"] as const).map((track) => (
                <div key={track}>
                  <h4 className="text-xs font-semibold uppercase text-muted-foreground mb-2">{track} track</h4>
                  <div className="space-y-2">
                    {(tracks[track] || []).length === 0 ? (
                      <p className="text-xs text-muted-foreground">No events</p>
                    ) : (
                      tracks[track].map((h: any) => (
                        <div key={h.id} className="text-xs border-l-2 pl-2 py-1" style={{ borderColor: "var(--border)" }}>
                          <div className="flex items-center gap-2">
                            <Badge variant="outline" className="text-[10px]">{h.toStatus.replace(/_/g, " ")}</Badge>
                            <span className="text-muted-foreground">{new Date(h.createdAt).toLocaleString()}</span>
                          </div>
                          {h.fromStatus && <div className="text-muted-foreground mt-0.5">from {h.fromStatus.replace(/_/g, " ")}</div>}
                          <div className="text-muted-foreground">by {h.actorType}{h.actorId ? ` (${h.actorId.slice(-6)})` : ""}</div>
                          {h.reason && <div className="text-muted-foreground italic mt-0.5">"{h.reason}"</div>}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Force-cancel dialog */}
      <Dialog open={showForceCancel} onOpenChange={(o) => !o && setShowForceCancel(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Force Cancel Order</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">This will cancel the order, release reserved stock, and trigger a refund stub if payment was captured. The action is audited.</p>
            <div>
              <Label>Reason</Label>
              <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Reason for force-cancel" rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setShowForceCancel(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleForceCancel}>
              <Ban className="w-4 h-4 mr-2" /> Force Cancel Order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
