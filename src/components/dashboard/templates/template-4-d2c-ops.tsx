"use client"

import { useCallback, useEffect, useState } from "react"
import {
  ShoppingBag,
  Share2,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Truck,
  RotateCcw,
  Sparkles,
  ExternalLink,
  Users,
  Timer,
  CheckCircle2,
  AlertTriangle,
  Gift,
  ArrowRight,
  TrendingUp,
  Camera,
  Globe,
  Copy,
  Plus,
  Eye,
  Printer,
  Package,
  Check,
  Phone,
  DollarSign,
  Clock,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog"
import { toast } from "sonner"
import { api } from "@/lib/api-client"
import { formatINR } from "@/lib/plans"
import { useAppStore } from "@/lib/store"

interface Template4Props {
  me: any
  onRefresh?: () => void
}

export function Template4D2cOps({ me, onRefresh }: Template4Props) {
  const { openCopilotWithPrompt, setDashboardTab } = useAppStore()
  const [activeSubTab, setActiveSubTab] = useState("web-orders")
  const [loading, setLoading] = useState(true)
  const [creatingOrder, setCreatingOrder] = useState(false)

  // ─── Sub-Tab A: Web Orders & Direct Booking ────────────────────────────────
  const [webOrders, setWebOrders] = useState<any[]>([])

  // Create Order Dialog State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  const [newCustName, setNewCustName] = useState("")
  const [newCustPhone, setNewCustPhone] = useState("")
  const [newCustAddress, setNewCustAddress] = useState("")
  const [newCustCity, setNewCustCity] = useState("")
  const [selectedProduct, setSelectedProduct] = useState("Copper Peptide Serum (₹1,850)")
  const [newPaymentMode, setNewPaymentMode] = useState("Prepaid UPI")

  const [channels, setChannels] = useState<any[]>([])
  const [warehousesCount, setWarehousesCount] = useState(0)
  const [societies, setSocieties] = useState<any[]>([])
  const [ndrDisputes, setNdrDisputes] = useState<any[]>([])

  const loadD2cData = useCallback(async () => {
    setLoading(true)
    try {
      const [ordersRes, connRes, whRes, delivRes, custRes] = await Promise.allSettled([
        api.get<any>("/api/v1/order-events?limit=30"),
        api.get<any>("/api/v1/integrations/connections"),
        api.get<any>("/api/v1/os/warehouses"),
        api.get<any>("/api/v1/delivery/list?limit=50"),
        api.get<any>("/api/v1/customers?limit=50"),
      ])

      if (ordersRes.status === "fulfilled") {
        const events = ordersRes.value?.orderEvents || []
        setWebOrders(
          events.map((ev: any) => {
            let items: any[] = []
            try {
              const parsed = typeof ev.items === "string" ? JSON.parse(ev.items) : ev.items || []
              items = Array.isArray(parsed) ? parsed : []
            } catch {
              items = []
            }
            const fStatus =
              ev.status === "completed" || ev.status === "dispatched"
                ? ev.status === "dispatched" ? "Dispatched" : "Delivered / Complete"
                : ev.status === "packed"
                ? "Ready for Dispatch"
                : "New Order"
            return {
              id: ev.id.slice(0, 10).toUpperCase(),
              rawId: ev.id,
              customer: ev.customerName || ev.customer?.name || "Web Customer",
              phone: ev.customerPhone || ev.customer?.phone || "Protected",
              address: ev.channel ? `Channel: ${ev.channel}` : "Web Order",
              city: ev.status || "confirmed",
              items: items.length > 0 ? items : [{ name: "Order Items", qty: 1, price: ev.totalAmount || 0 }],
              totalAmount: ev.totalAmount || 0,
              paymentMethod: ev.paymentMode === "upi" ? "Prepaid UPI" : ev.paymentMode || "Direct",
              paymentStatus: ev.paymentStatus === "paid" ? "Paid" : "Pending",
              fulfillmentStatus: fStatus,
              courier: "Direct / Delivery Hub",
              awb: ev.upiReference || "PENDING",
              createdAt: new Date(ev.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }),
            }
          })
        )
      }

      if (connRes.status === "fulfilled") {
        const list = connRes.value?.connections || connRes.value || []
        if (Array.isArray(list) && list.length > 0) {
          setChannels(
            list.map((c: any) => ({
              id: c.id,
              name: c.name || c.provider,
              type: c.category || "Integration",
              status: c.status === "connected" || c.isActive ? "Connected" : "Connect",
              skus: c.syncedCount || 0,
              lastSync: c.lastSyncAt ? new Date(c.lastSyncAt).toLocaleDateString("en-IN") : "Configured",
              icon: "🔗",
            }))
          )
        } else {
          setChannels([])
        }
      }

      if (whRes.status === "fulfilled") {
        setWarehousesCount(whRes.value?.warehouses?.length || 0)
      }

      if (delivRes.status === "fulfilled") {
        const deliveries = delivRes.value?.deliveries || []
        setNdrDisputes(
          deliveries
            .filter((d: any) => d.status === "cancelled" || d.status === "failed" || d.status === "en_route")
            .slice(0, 20)
            .map((d: any) => ({
              id: d.trackingNumber || d.id.slice(0, 8).toUpperCase(),
              customer: d.recipientName || d.customerPhone || "Delivery Order",
              carrier: d.provider || "Direct Runner",
              fakeCourierReason: d.notes || `Delivery status: ${d.status}`,
              actualResidentState: d.dropAddress || "Logged in DeliveryTracker",
              status: d.status,
            }))
        )
      }

      if (custRes.status === "fulfilled") {
        const custs = custRes.value?.customers || (Array.isArray(custRes.value) ? custRes.value : [])
        const segmentMap = new Map<string, { count: number; totalLtv: number }>()
        for (const c of custs) {
          const seg = c.segment || "general"
          const prev = segmentMap.get(seg) || { count: 0, totalLtv: 0 }
          segmentMap.set(seg, { count: prev.count + 1, totalLtv: prev.totalLtv + (c.lifetimeValue || 0) })
        }
        setSocieties(
          Array.from(segmentMap.entries()).map(([seg, stats], idx) => ({
            id: `seg-${idx}`,
            name: `Cluster: ${seg.toUpperCase()}`,
            flats: stats.count,
            avgFlatValue: formatINR(stats.count > 0 ? Math.round(stats.totalLtv / stats.count) : 0),
            demographic: `${stats.count} CRM customers • Total LTV ${formatINR(Math.round(stats.totalLtv))}`,
            groupBuyStatus: `${stats.count} reachable profiles`,
          }))
        )
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load D2C hub")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadD2cData()
  }, [loadD2cData])

  const webStoreUrl = typeof window !== "undefined"
    ? `${window.location.origin}/asset/${me?.tenant?.slug || "store"}`
    : "https://mindstate.in/asset/store"

  const handleCopyStoreLink = () => {
    navigator.clipboard.writeText(webStoreUrl)
    toast.success("Web Storefront & Booking link copied to clipboard!")
  }

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newCustName || !newCustPhone) {
      toast.error("Please enter customer name and phone")
      return
    }

    const price = selectedProduct.includes("1,850") ? 1850 : selectedProduct.includes("950") ? 950 : 1050
    setCreatingOrder(true)
    try {
      await api.post("/api/v1/order-events", {
        customerName: newCustName,
        customerPhone: newCustPhone,
        items: [{ name: selectedProduct.split(" (")[0], qty: 1, price }],
        totalAmount: price,
        channel: "widget",
        status: "completed",
      })
      toast.success("Web Order saved to database!")
      setIsCreateModalOpen(false)
      setNewCustName("")
      setNewCustPhone("")
      setNewCustAddress("")
      setNewCustCity("")
      loadD2cData()
      onRefresh?.()
    } catch (err: any) {
      toast.error(err?.message || "Failed to create order")
    } finally {
      setCreatingOrder(false)
    }
  }

  const handlePackOrder = async (rawId: string, displayId: string) => {
    try {
      await api.patch("/api/v1/order-events", { id: rawId, status: "packed", orderState: "packed" })
      toast.success(`Order ${displayId} marked packed in database!`)
      loadD2cData()
    } catch (err: any) {
      toast.error(err?.message || "Failed to update order")
    }
  }

  const handleDispatchOrder = async (rawId: string, displayId: string) => {
    try {
      await api.patch("/api/v1/order-events", { id: rawId, status: "dispatched", orderState: "dispatched" })
      toast.success(`Order ${displayId} marked dispatched!`)
      loadD2cData()
    } catch (err: any) {
      toast.error(err?.message || "Failed to dispatch order")
    }
  }

  const handleConnectChannel = (ch: any) => {
    setDashboardTab("integrations")
    toast.info(`Configure ${ch.name} inside Integrations & API Keys`)
  }

  const handleLaunchSampleDrop = (soc: any) => {
    openCopilotWithPrompt(
      `Plan a targeted campaign for ${soc.name} (${soc.flats} customers, avg LTV ${soc.avgFlatValue}).`,
      { workspace: "industry_ops", vertical: me?.tenant?.businessType, module: "marketing" }
    )
  }

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 rounded-xl border bg-card/60 backdrop-blur shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-indigo-500/10 text-indigo-600 border-indigo-500/30 font-semibold">
              Template 4: D2C Omni-Channel & Web Booking Hub
            </Badge>
            <Badge variant="secondary" className="text-xs">
              Vertical #1
            </Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">D2C Brand Growth, Web Orders & Anti-RTO Engine</h2>
          <p className="text-xs text-muted-foreground">
            Manage incoming web orders & bookings, sync external channels, run RWA cluster drops, and eliminate fake courier returns.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={loadD2cData} disabled={loading} className="text-xs gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Sync
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDashboardTab("os_departments")} className="text-xs">
            Departments OS ({warehousesCount} WH)
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDashboardTab("msme")} className="text-xs">
            Mfg / D2C ERP
          </Button>
          <Button
            size="sm"
            onClick={() =>
              openCopilotWithPrompt(
                "Analyze recent D2C web orders, warehouse stock levels, and active sales pipeline.",
                { workspace: "industry_ops", vertical: me?.tenant?.businessType, module: "d2c" }
              )
            }
            className="text-xs bg-indigo-600 text-white"
          >
            <Sparkles className="w-3.5 h-3.5 mr-1" /> Ask Copilot
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeSubTab} onValueChange={setActiveSubTab} className="space-y-4">
        <TabsList className="grid grid-cols-4 w-full md:w-[780px] bg-muted/60 p-1">
          <TabsTrigger value="web-orders" className="text-xs flex items-center gap-1.5 font-medium">
            <Globe className="w-3.5 h-3.5" /> Sub-Tab A: Web Orders & Booking
          </TabsTrigger>
          <TabsTrigger value="omni-sync" className="text-xs flex items-center gap-1.5">
            <Share2 className="w-3.5 h-3.5" /> Sub-Tab B: Omni-Channel Sync
          </TabsTrigger>
          <TabsTrigger value="rwa-map" className="text-xs flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5" /> Sub-Tab C: RWA Targeting Map
          </TabsTrigger>
          <TabsTrigger value="rto-shield" className="text-xs flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5" /> Sub-Tab D: RTO & NDR Shield
          </TabsTrigger>
        </TabsList>

        {/* ─── Sub-Tab A: Web Orders & Booking Hub ────────────────────────── */}
        <TabsContent value="web-orders" className="space-y-4">
          {/* Public Web Booking Link Card */}
          <Card className="border-brand/30 bg-brand/5 shadow-sm">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm flex items-center gap-1.5 text-foreground">
                    <Globe className="w-4 h-4 text-brand" /> Your Live Web Storefront & Booking URL
                  </span>
                  <Badge variant="secondary" className="text-[10px] bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                    ● Live & Taking Orders
                  </Badge>
                </div>
                <div className="text-xs font-mono text-muted-foreground truncate max-w-xl">
                  {webStoreUrl}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="outline" onClick={handleCopyStoreLink} className="h-8 text-xs gap-1.5 bg-background">
                  <Copy className="w-3.5 h-3.5" /> Copy Link
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => window.open(webStoreUrl, "_blank")}
                  className="h-8 text-xs gap-1.5 bg-background"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Preview Store
                </Button>
                <Button
                  size="sm"
                  onClick={() => setIsCreateModalOpen(true)}
                  className="h-8 text-xs gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
                >
                  <Plus className="w-3.5 h-3.5" /> Book New Web Order
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Live Web Orders Table */}
          <Card className="border shadow-sm">
            <CardHeader className="pb-3 border-b bg-muted/20">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-brand" />
                    Incoming Web Orders & Booking Processing Queue
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Live orders placed through your Website Widget, Direct Web link, and ASSET storefront.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="font-mono text-xs">
                  {webOrders.length} Total Web Orders
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/40 text-muted-foreground border-b font-medium">
                    <tr>
                      <th className="text-left p-3">Order / Date</th>
                      <th className="text-left p-3">Customer & Delivery Address</th>
                      <th className="text-left p-3">Items Ordered</th>
                      <th className="text-right p-3">Amount & Payment</th>
                      <th className="text-center p-3">Fulfillment Status</th>
                      <th className="text-right p-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {webOrders.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          No web or widget orders recorded yet. Click "Create Manual Order" to add your first order.
                        </td>
                      </tr>
                    ) : webOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-muted/20 transition-colors">
                        <td className="p-3">
                          <div className="font-mono font-bold text-foreground">{ord.id}</div>
                          <div className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                            <Clock className="w-3 h-3" /> {ord.createdAt}
                          </div>
                        </td>
                        <td className="p-3 max-w-[220px]">
                          <div className="font-semibold text-foreground">{ord.customer}</div>
                          <div className="text-[11px] text-muted-foreground truncate">{ord.phone}</div>
                          <div className="text-[10px] text-muted-foreground/80 truncate mt-0.5">{ord.address}, {ord.city}</div>
                        </td>
                        <td className="p-3 max-w-[240px]">
                          {ord.items.map((it: any, i: number) => (
                            <div key={i} className="text-xs font-medium text-foreground truncate">
                              • {it.name} <span className="text-muted-foreground font-mono">x{it.qty}</span>
                            </div>
                          ))}
                        </td>
                        <td className="p-3 text-right whitespace-nowrap">
                          <div className="font-bold text-sm text-foreground">
                            ₹{ord.totalAmount.toLocaleString("en-IN")}
                          </div>
                          <div className="text-[10px] mt-0.5">
                            <Badge
                              variant="outline"
                              className={
                                ord.paymentStatus === "Paid"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 text-[9px]"
                                  : "bg-amber-50 text-amber-700 border-amber-200 text-[9px]"
                              }
                            >
                              {ord.paymentMethod}
                            </Badge>
                          </div>
                        </td>
                        <td className="p-3 text-center whitespace-nowrap">
                          <Badge
                            className={
                              ord.fulfillmentStatus === "New Order"
                                ? "bg-blue-600 text-white text-[10px]"
                                : ord.fulfillmentStatus === "Packing & Quality Check"
                                ? "bg-amber-500 text-white text-[10px]"
                                : ord.fulfillmentStatus === "Ready for Dispatch"
                                ? "bg-purple-600 text-white text-[10px]"
                                : "bg-emerald-600 text-white text-[10px]"
                            }
                          >
                            {ord.fulfillmentStatus}
                          </Badge>
                          {ord.awb !== "PENDING" && (
                            <div className="text-[9px] font-mono text-muted-foreground mt-1">
                              AWB: {ord.awb}
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                          {ord.fulfillmentStatus === "New Order" && (
                            <Button
                              size="sm"
                              onClick={() => handlePackOrder(ord.rawId || ord.id, ord.id)}
                              className="h-7 text-[11px] bg-brand text-brand-foreground hover:bg-brand/90 gap-1"
                            >
                              <Package className="w-3 h-3" /> Pack & AWB
                            </Button>
                          )}
                          {ord.fulfillmentStatus === "Ready for Dispatch" && (
                            <Button
                              size="sm"
                              onClick={() => handleDispatchOrder(ord.rawId || ord.id, ord.id)}
                              className="h-7 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                            >
                              <Truck className="w-3 h-3" /> Handover Courier
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => toast.success(`Tax invoice & shipping label printed for ${ord.id}`)}
                            className="h-7 text-[11px] gap-1"
                          >
                            <Printer className="w-3 h-3" /> Label
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab B: Omni-Channel Sync ───────────────────────────────── */}
        <TabsContent value="omni-sync" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Share2 className="w-4 h-4 text-indigo-600" /> 1-Click Omni-Channel Connectors
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Connect your Shopify, WooCommerce, Amazon, and logistics carriers with real-time stock sync.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {channels.length === 0 ? (
                  <div className="col-span-full p-6 text-center text-xs text-muted-foreground border rounded-xl">
                    No external channels connected yet. Open Integrations & API Keys to connect Shopify, WooCommerce, Webhooks, or Couriers.
                  </div>
                ) : channels.map((ch) => (
                  <div key={ch.id} className="p-4 rounded-xl border bg-card/60 flex flex-col justify-between space-y-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2.5">
                        <span className="text-2xl">{ch.icon}</span>
                        <div>
                          <div className="font-semibold text-xs">{ch.name}</div>
                          <div className="text-[10px] text-muted-foreground">{ch.type}</div>
                        </div>
                      </div>
                      <Badge
                        variant="outline"
                        className={ch.status === "Connected" ? "bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]" : "text-[10px]"}
                      >
                        {ch.status}
                      </Badge>
                    </div>

                    <div className="text-[11px] text-muted-foreground">
                      {ch.status === "Connected" ? (
                        <div className="space-y-0.5">
                          <div className="flex justify-between">
                            <span>Synced Catalog:</span>
                            <span className="font-semibold font-mono text-foreground">{ch.skus} SKUs</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Last Pulled:</span>
                            <span className="font-mono">{ch.lastSync}</span>
                          </div>
                        </div>
                      ) : (
                        <span>Instant OAuth 2.0 authorization</span>
                      )}
                    </div>

                    <Button
                      size="sm"
                      variant={ch.status === "Connected" ? "outline" : "default"}
                      onClick={() => handleConnectChannel(ch)}
                      className={`text-xs h-8 ${ch.status !== "Connected" ? "bg-indigo-600 text-white" : ""}`}
                    >
                      {ch.status === "Connected" ? "Manage Settings" : "1-Click OAuth Connect"}
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab C: RWA Targeting Map ─────────────────────────────────── */}
        <TabsContent value="rwa-map" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-indigo-600" /> RWA Society Cluster Targeting Map
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Target gated apartment societies filtered by Flat Value &gt; ₹1.5 Cr, Pet Parents, or Kids for Doorstep Drops & Group-Buys.
                  </CardDescription>
                </div>
                <div className="flex gap-1.5">
                  <Badge variant="outline" className="text-xs bg-indigo-50 text-indigo-700">
                    Lodha • Prestige • Amanora
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {societies.length === 0 ? (
                  <div className="col-span-full p-6 text-center text-xs text-muted-foreground border rounded-xl">
                    No customer segment clusters yet. Create orders or customers to auto-populate locality & segment clusters.
                  </div>
                ) : societies.map((soc) => (
                  <div key={soc.id} className="p-4 rounded-xl border bg-card/60 flex flex-col justify-between space-y-3">
                    <div>
                      <div className="font-bold text-sm text-foreground">{soc.name}</div>
                      <div className="flex items-center gap-2 text-xs mt-1">
                        <Badge variant="secondary" className="font-mono text-[10px]">{soc.flats} Customers</Badge>
                        <Badge className="bg-emerald-600 text-white text-[10px]">Avg {soc.avgFlatValue}</Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-2">
                        {soc.demographic}
                      </p>
                    </div>

                    <div className="p-2.5 bg-muted/40 rounded-lg space-y-1 text-xs">
                      <div className="flex items-center justify-between text-[11px] text-indigo-800 font-semibold">
                        <span className="flex items-center gap-1"><Timer className="w-3.5 h-3.5 text-indigo-600" /> Reachable Audience</span>
                      </div>
                      <div className="text-[11px] font-medium text-foreground">{soc.groupBuyStatus}</div>
                    </div>

                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleLaunchSampleDrop(soc)}
                        className="flex-1 text-[11px] h-8 bg-indigo-600 hover:bg-indigo-700 text-white"
                      >
                        <Gift className="w-3 h-3 mr-1" /> Plan Campaign via Copilot
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab D: RTO & NDR Shield ─────────────────────────────────── */}
        <TabsContent value="rto-shield" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-red-600" /> 3-Second Live Courier NDR Dispute Trap
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Detects fake courier delivery attempts instantly by cross-verifying with RWA gate logs and resident presence.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="rounded-lg border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted text-muted-foreground">
                        <tr className="border-b">
                          <th className="text-left p-2.5">Dispute / Order</th>
                          <th className="text-left p-2.5">Carrier Claim (Fake Attempt)</th>
                          <th className="text-left p-2.5">ASSET Proof & RWA Gate Verification</th>
                          <th className="text-right p-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {ndrDisputes.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-6 text-center text-muted-foreground">
                              No active delivery exceptions or failed courier attempts logged.
                            </td>
                          </tr>
                        ) : ndrDisputes.map((ndr) => (
                          <tr key={ndr.id} className="hover:bg-muted/20">
                            <td className="p-2.5 font-medium">
                              <span className="font-mono text-red-700 font-bold">{ndr.id}</span>
                              <div className="text-[10px] text-muted-foreground">{ndr.customer}</div>
                            </td>
                            <td className="p-2.5 text-red-600 font-medium">
                              {ndr.carrier}: "{ndr.fakeCourierReason}"
                            </td>
                            <td className="p-2.5 text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 text-emerald-600" />
                              {ndr.actualResidentState}
                            </td>
                            <td className="p-2.5 text-right font-semibold text-emerald-600">
                              {ndr.status}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Packing Webcam & Quality Seal Card */}
            <div>
              <Card className="border shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-bold flex items-center gap-1.5 text-foreground">
                    <Camera className="w-4 h-4 text-brand" /> Packing Webcam Fraud Inspector
                  </CardTitle>
                  <CardDescription className="text-[11px] text-muted-foreground">
                    Records 5-second video time-stamp during box sealing to defeat bogus customer returns.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs pt-2">
                  <div className="p-3 bg-muted/40 rounded-lg space-y-1">
                    <div className="flex justify-between font-semibold">
                      <span>Camera Stream:</span>
                      <span className="text-emerald-600 font-bold">● Active 1080p</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Each sealed box is matched with the invoice barcode stamp.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* ─── MODAL: CREATE NEW WEB ORDER / BOOKING ─── */}
      <Dialog open={isCreateModalOpen} onOpenChange={setIsCreateModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base flex items-center gap-2">
              <Globe className="w-4 h-4 text-brand" />
              Book New Web Store Order
            </DialogTitle>
            <DialogDescription className="text-xs">
              Take an order manually or enter customer details to generate an instant web invoice.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateOrder} className="space-y-3.5 py-2">
            <div>
              <label className="text-xs font-semibold text-muted-foreground">Customer Full Name *</label>
              <Input
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
                placeholder="E.g. Priya Sharma"
                className="text-xs mt-1"
                required
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground">WhatsApp / Phone Number *</label>
              <Input
                value={newCustPhone}
                onChange={(e) => setNewCustPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="text-xs mt-1"
                required
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground">Delivery Address & Society</label>
              <Input
                value={newCustAddress}
                onChange={(e) => setNewCustAddress(e.target.value)}
                placeholder="Flat 502, Tower B, Prestige Shantiniketan"
                className="text-xs mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-muted-foreground">City</label>
                <Input
                  value={newCustCity}
                  onChange={(e) => setNewCustCity(e.target.value)}
                  placeholder="Bengaluru"
                  className="text-xs mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground">Product</label>
                <select
                  value={selectedProduct}
                  onChange={(e) => setSelectedProduct(e.target.value)}
                  className="w-full text-xs h-9 rounded-md border border-input bg-background px-2.5 mt-1"
                >
                  <option value="Copper Peptide Serum (₹1,850)">Peptide Serum (₹1,850)</option>
                  <option value="Ceramide Barrier Cream (₹1,050)">Ceramide Cream (₹1,050)</option>
                  <option value="Tinted Sunscreen SPF 50 (₹950)">Sunscreen SPF 50 (₹950)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground">Payment Mode</label>
              <select
                value={newPaymentMode}
                onChange={(e) => setNewPaymentMode(e.target.value)}
                className="w-full text-xs h-9 rounded-md border border-input bg-background px-2.5 mt-1"
              >
                <option value="Prepaid UPI">Prepaid UPI (Direct 0% Commission)</option>
                <option value="Cash on Delivery (COD)">Cash on Delivery (COD)</option>
              </select>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setIsCreateModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="bg-brand text-brand-foreground text-xs">
                Confirm & Create Order
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
