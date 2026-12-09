"use client"
import { useEffect, useState } from "react"
import { Loader2, Building2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

export default function AdminB2BOrdersPage() {
  const [loading, setLoading] = useState(true)
  const [orders, setOrders] = useState<any[]>([])
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  useEffect(() => {
    fetch("/api/v1/admin/marketplace-orders/b2b?limit=50", { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json()).then((d) => { setOrders(d.rows || []); setLoading(false) }).catch(() => setLoading(false))
  }, [])

  if (loading) return <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin" /></div>

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold flex items-center gap-2"><Building2 className="w-6 h-6" /> B2B Orders ({orders.length})</h1>
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">All B2B Orders</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[600px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left p-3 font-medium">Order #</th>
                  <th className="text-left p-3 font-medium">Seller</th>
                  <th className="text-left p-3 font-medium">Buyer GSTIN</th>
                  <th className="text-left p-3 font-medium">Total (₹)</th>
                  <th className="text-left p-3 font-medium">Payment Terms</th>
                  <th className="text-left p-3 font-medium">Payment Status</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-left p-3 font-medium">Placed</th>
                </tr>
              </thead>
              <tbody>
                {orders.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">No B2B orders found</td></tr>}
                {orders.map((o) => (
                  <tr key={o.id} className="border-b hover:bg-muted/30">
                    <td className="p-3 font-mono text-xs">{o.orderNumber}</td>
                    <td className="p-3">{o.tenantId?.slice(0, 8)}</td>
                    <td className="p-3 font-mono text-xs">{o.buyerGstin}</td>
                    <td className="p-3">₹{(o.grandTotalPaise / 100).toLocaleString("en-IN")}</td>
                    <td className="p-3"><Badge variant="outline" className="text-xs">{o.paymentTerms}</Badge></td>
                    <td className="p-3"><Badge variant={o.paymentStatus === "paid" ? "default" : "secondary"} className="text-xs">{o.paymentStatus}</Badge></td>
                    <td className="p-3"><Badge variant="outline" className="text-xs">{o.status}</Badge></td>
                    <td className="p-3 text-xs">{new Date(o.placedAt).toLocaleDateString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
