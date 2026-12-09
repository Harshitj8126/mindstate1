"use client"

import { useEffect, useState, useCallback } from "react"
import { useRouter } from "next/navigation"
import { Loader2, ShoppingCart, Search, Filter, ChevronLeft, ChevronRight } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "sonner"

const ORDER_STATES = [
  "placed", "confirmed", "accepted", "packed", "ready_for_pickup",
  "out_for_delivery", "delivered", "completed",
  "cancelled_by_customer", "cancelled_by_merchant", "cancelled_by_system",
]
const PAYMENT_STATUSES = [
  "pending", "authorized", "captured", "failed", "refunded",
  "partially_refunded", "cod_pending", "cod_collected", "cod_failed",
]

const PAGE_SIZE = 50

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

export default function AdminMarketplaceOrdersPage() {
  const router = useRouter()
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  const [orders, setOrders] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(0)
  const [filters, setFilters] = useState({
    tenantId: "",
    orderState: "",
    paymentStatus: "",
    search: "",
    dateFrom: "",
    dateTo: "",
  })
  const [stats, setStats] = useState<any>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      params.set("limit", String(PAGE_SIZE))
      params.set("offset", String(page * PAGE_SIZE))
      if (filters.tenantId) params.set("tenantId", filters.tenantId)
      if (filters.orderState) params.set("orderState", filters.orderState)
      if (filters.paymentStatus) params.set("paymentStatus", filters.paymentStatus)
      if (filters.search) params.set("search", filters.search)
      if (filters.dateFrom) params.set("dateFrom", filters.dateFrom)
      if (filters.dateTo) params.set("dateTo", filters.dateTo)
      const res = await fetch(`/api/v1/admin/marketplace-orders?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to load")
      setOrders(data.rows || [])
      setTotal(data.total || 0)
    } catch (e: any) {
      toast.error(e.message || "Failed to load orders")
    } finally {
      setLoading(false)
    }
  }, [token, page, filters])

  const loadStats = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/admin/marketplace-orders/dashboard", {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (res.ok) setStats(data)
    } catch {
      // Silent — stats are non-critical
    }
  }, [token])

  useEffect(() => { load() }, [load])
  useEffect(() => { loadStats() }, [loadStats])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ShoppingCart className="w-6 h-6" /> Marketplace Orders
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          All marketplace orders across all tenants. {total} total.
        </p>
      </div>

      {/* Dashboard stats cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">GMV Today</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{stats ? fmtINR(stats.gmvTodayPaise) : "—"}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Orders Today</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{stats?.ordersToday ?? "—"}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Avg Order Value</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{stats ? fmtINR(stats.avgOrderValuePaise) : "—"}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Refund Rate</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{stats ? `${stats.refundRate}%` : "—"}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Settlement Pending</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{stats ? fmtINR(stats.settlementPendingPaise) : "—"}</div></CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2"><Filter className="w-4 h-4" /> Filters</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
              <Input
                placeholder="Search order #"
                value={filters.search}
                onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                className="pl-9"
              />
            </div>
          </div>
          <Input
            placeholder="Tenant ID"
            value={filters.tenantId}
            onChange={(e) => setFilters({ ...filters, tenantId: e.target.value })}
          />
          <Select value={filters.orderState || "all"} onValueChange={(v) => setFilters({ ...filters, orderState: v === "all" ? "" : v })}>
            <SelectTrigger><SelectValue placeholder="Order State" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All States</SelectItem>
              {ORDER_STATES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filters.paymentStatus || "all"} onValueChange={(v) => setFilters({ ...filters, paymentStatus: v === "all" ? "" : v })}>
            <SelectTrigger><SelectValue placeholder="Payment Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Payments</SelectItem>
              {PAYMENT_STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace(/_/g, " ")}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input
            type="date"
            value={filters.dateFrom}
            onChange={(e) => setFilters({ ...filters, dateFrom: e.target.value })}
          />
          <Input
            type="date"
            value={filters.dateTo}
            onChange={(e) => setFilters({ ...filters, dateTo: e.target.value })}
          />
          <div className="flex gap-2 lg:col-span-6">
            <Button onClick={() => { setPage(0); load() }}>Apply Filters</Button>
            <Button variant="outline" onClick={() => { setFilters({ tenantId: "", orderState: "", paymentStatus: "", search: "", dateFrom: "", dateTo: "" }); setPage(0); }}>Clear</Button>
          </div>
        </CardContent>
      </Card>

      {/* Orders table */}
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">Orders ({total})</CardTitle></CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin" /></div>
          ) : (
            <div className="max-h-[600px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>
                    <th className="text-left p-3 font-medium">Order #</th>
                    <th className="text-left p-3 font-medium">Tenant</th>
                    <th className="text-left p-3 font-medium">Consumer</th>
                    <th className="text-right p-3 font-medium">Total</th>
                    <th className="text-left p-3 font-medium">Payment</th>
                    <th className="text-left p-3 font-medium">Order State</th>
                    <th className="text-left p-3 font-medium">Placed At</th>
                    <th className="text-center p-3 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.length === 0 ? (
                    <tr><td colSpan={8} className="text-center p-8 text-muted-foreground">No orders found</td></tr>
                  ) : (
                    orders.map((o) => {
                      const customer = (() => { try { return JSON.parse(o.customerSnapshotJson) } catch { return {} } })()
                      return (
                        <tr
                          key={o.id}
                          className="border-b hover:bg-muted/30 cursor-pointer"
                          onClick={() => router.push(`/admin/marketplace-orders/${o.id}`)}
                        >
                          <td className="p-3 font-mono text-xs">{o.orderNumber}</td>
                          <td className="p-3 truncate max-w-[160px]">{o.tenant?.name || o.tenantId.slice(0, 8)}</td>
                          <td className="p-3 truncate max-w-[140px]">{customer.name || customer.phone || "—"}</td>
                          <td className="p-3 text-right font-medium">{fmtINR(o.grandTotalPaise)}</td>
                          <td className="p-3"><Badge variant={payColor(o.paymentStatus)} className="text-xs">{o.paymentStatus.replace(/_/g, " ")}</Badge></td>
                          <td className="p-3"><Badge variant={stateColor(o.orderState)} className="text-xs">{o.orderState.replace(/_/g, " ")}</Badge></td>
                          <td className="p-3 text-xs text-muted-foreground">{new Date(o.placedAt).toLocaleString()}</td>
                          <td className="p-3 text-center">
                            <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); router.push(`/admin/marketplace-orders/${o.id}`) }}>View</Button>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Pagination */}
      {total > PAGE_SIZE && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">Page {page + 1} of {totalPages} ({total} total)</p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
              <ChevronLeft className="w-4 h-4 mr-1" /> Prev
            </Button>
            <Button variant="outline" disabled={page + 1 >= totalPages} onClick={() => setPage(page + 1)}>
              Next <ChevronRight className="w-4 h-4 ml-1" />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
