"use client"

import { useState } from "react"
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
import { formatINR } from "@/lib/plans"

interface Template4Props {
  me: any
  onRefresh?: () => void
}

export function Template4D2cOps({ me, onRefresh }: Template4Props) {
  const [activeSubTab, setActiveSubTab] = useState("web-orders")

  // ─── Sub-Tab A: Web Orders & Direct Booking ────────────────────────────────
  const [webOrders, setWebOrders] = useState<any[]>([
    {
      id: "WEB-9021",
      customer: "Ananya Deshmukh",
      phone: "+91 98201 44812",
      address: "Tower B - Flat 402, Lodha Park, Worli",
      city: "Mumbai - 400018",
      items: [
        { name: "Copper Peptide Anti-Aging Serum (30ml)", qty: 1, price: 1850 },
        { name: "Hydrating Ceramide Barrier Cream (50g)", qty: 1, price: 1050 },
      ],
      totalAmount: 2900,
      paymentMethod: "Prepaid UPI",
      paymentStatus: "Paid",
      fulfillmentStatus: "New Order",
      courier: "Delhivery Surface",
      awb: "PENDING",
      createdAt: "10 mins ago",
    },
    {
      id: "WEB-9018",
      customer: "Vikramaditya Rao",
      phone: "+91 98450 11982",
      address: "Tower 4, Apt 1102, Prestige Shantiniketan, Whitefield",
      city: "Bengaluru - 560048",
      items: [
        { name: "Broad Spectrum Tinted Sunscreen SPF 50+", qty: 2, price: 950 },
      ],
      totalAmount: 1900,
      paymentMethod: "Cash on Delivery (COD)",
      paymentStatus: "Pending",
      fulfillmentStatus: "Packing & Quality Check",
      courier: "Shadowfax Express",
      awb: "SFX9920148",
      createdAt: "1 hour ago",
    },
    {
      id: "WEB-8994",
      customer: "Sanya Malhotra",
      phone: "+91 97110 33419",
      address: "D-14, Ground Floor, Vasant Vihar",
      city: "New Delhi - 110057",
      items: [
        { name: "Vitamin C 15% Glow Booster (30ml)", qty: 1, price: 1100 },
        { name: "Gentle Lipid Cleanser (150ml)", qty: 1, price: 400 },
      ],
      totalAmount: 1500,
      paymentMethod: "Prepaid UPI",
      paymentStatus: "Paid",
      fulfillmentStatus: "Dispatched",
      courier: "Shiprocket / Bluedart",
      awb: "BD99482110",
      createdAt: "Yesterday, 4:30 PM",
    },
  ])

  // Create Order Dialog State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false)
  const [newCustName, setNewCustName] = useState("")
  const [newCustPhone, setNewCustPhone] = useState("")
  const [newCustAddress, setNewCustAddress] = useState("")
  const [newCustCity, setNewCustCity] = useState("")
  const [selectedProduct, setSelectedProduct] = useState("Copper Peptide Serum (₹1,850)")
  const [newPaymentMode, setNewPaymentMode] = useState("Prepaid UPI")

  const webStoreUrl = typeof window !== "undefined"
    ? `${window.location.origin}/asset/${me?.tenant?.id ? "store" : "auraglow"}`
    : "https://mindstate.in/asset/store"

  const handleCopyStoreLink = () => {
    navigator.clipboard.writeText(webStoreUrl)
    toast.success("Web Storefront & Booking link copied to clipboard!")
  }

  const handleCreateOrder = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newCustName || !newCustPhone) {
      toast.error("Please enter customer name and phone")
      return
    }

    const price = selectedProduct.includes("1,850") ? 1850 : selectedProduct.includes("950") ? 950 : 1050
    const newOrder = {
      id: `WEB-${Math.floor(1000 + Math.random() * 9000)}`,
      customer: newCustName,
      phone: newCustPhone,
      address: newCustAddress || "Direct Web Booking",
      city: newCustCity || "Local",
      items: [{ name: selectedProduct.split(" (")[0], qty: 1, price }],
      totalAmount: price,
      paymentMethod: newPaymentMode,
      paymentStatus: newPaymentMode.includes("Prepaid") ? "Paid" : "Pending",
      fulfillmentStatus: "New Order",
      courier: "Delhivery Surface",
      awb: "PENDING",
      createdAt: "Just now",
    }

    setWebOrders([newOrder, ...webOrders])
    toast.success(`Web Order ${newOrder.id} booked successfully!`)
    setIsCreateModalOpen(false)
    setNewCustName("")
    setNewCustPhone("")
    setNewCustAddress("")
    setNewCustCity("")
  }

  const handlePackOrder = (id: string) => {
    setWebOrders((prev) =>
      prev.map((o) =>
        o.id === id
          ? {
              ...o,
              fulfillmentStatus: "Ready for Dispatch",
              awb: `DEL${Math.floor(10000000 + Math.random() * 90000000)}`,
            }
          : o
      )
    )
    toast.success(`Order ${id} packed! AWB shipping label generated.`)
  }

  const handleDispatchOrder = (id: string) => {
    setWebOrders((prev) =>
      prev.map((o) => (o.id === id ? { ...o, fulfillmentStatus: "Dispatched" } : o))
    )
    toast.success(`Order ${id} dispatched with courier! Tracking link sent to customer on WhatsApp.`)
  }

  // ─── Sub-Tab B: Omni-Channel Sync ──────────────────────────────────────────
  const [channels] = useState<any[]>([
    { id: "shopify", name: "Shopify Store", type: "Storefront", status: "Connected", skus: 84, lastSync: "12 mins ago", icon: "🛍️" },
    { id: "woocommerce", name: "WooCommerce", type: "Storefront", status: "Connect", skus: 0, lastSync: "Never", icon: "🌐" },
    { id: "amazon", name: "Amazon India Seller", type: "Marketplace", status: "Connected", skus: 42, lastSync: "1 hour ago", icon: "📦" },
    { id: "shiprocket", name: "Shiprocket API", type: "Logistics", status: "Connected", skus: 0, lastSync: "Real-time", icon: "🚀" },
    { id: "delhivery", name: "Delhivery Direct", type: "Logistics", status: "Connect", skus: 0, lastSync: "Never", icon: "🚚" },
    { id: "razorpay", name: "Razorpay Standard", type: "Payment", status: "Connected", skus: 0, lastSync: "Active", icon: "💳" },
  ])

  // ─── Sub-Tab C: RWA Targeting Map ──────────────────────────────────────────
  const [societies] = useState<any[]>([
    {
      id: "soc-1",
      name: "Lodha Park (Worli, Mumbai)",
      flats: 1450,
      avgFlatValue: "₹5.5 Cr+",
      demographic: "High LTV, Pet Owners & Families with Kids",
      sampleDropsActive: true,
      groupBuyStatus: "12 / 15 Orders (4h 12m left)",
    },
    {
      id: "soc-2",
      name: "Prestige Shantiniketan (Bengaluru)",
      flats: 2800,
      avgFlatValue: "₹2.2 Cr+",
      demographic: "Tech Execs, Families with Kids, Coffee Lovers",
      sampleDropsActive: true,
      groupBuyStatus: "18 / 15 Orders (UNLOCKED 25% OFF)",
    },
    {
      id: "soc-3",
      name: "Amanora Park Town (Hadapsar, Pune)",
      flats: 3200,
      avgFlatValue: "₹1.6 Cr+",
      demographic: "Young Couples, Fitness & Organic Enthusiasts",
      sampleDropsActive: false,
      groupBuyStatus: "Starting Tomorrow",
    },
  ])

  // ─── Sub-Tab D: RTO & NDR Shield ───────────────────────────────────────────
  const [ndrDisputes] = useState<any[]>([
    {
      id: "NDR-9921",
      customer: "Kavita Singhania (Order #D2C-8812)",
      phone: "+91 98*** **412",
      carrier: "Delhivery Surface",
      fakeCourierReason: "Customer unavailable / Gate closed",
      actualResidentState: "Resident was at home (RWA Gate confirmed courier never entered)",
      autoDisputeSent: true,
      status: "Dispute Won (Re-attempting today)",
    },
    {
      id: "NDR-9925",
      customer: "Rahul Deshmukh (Order #D2C-8830)",
      phone: "+91 99*** **780",
      carrier: "Shadowfax Express",
      fakeCourierReason: "Customer address untraceable",
      actualResidentState: "Tower C Flat 502 exists and resident active on ASSET",
      autoDisputeSent: true,
      status: "3-Sec NDR Trap Triggered",
    },
  ])

  const handleConnectChannel = (ch: any) => {
    toast.success(`1-Click OAuth flow launched for ${ch.name}!`)
  }

  const handleLaunchSampleDrop = (soc: any) => {
    toast.success(`Physical Doorstep Sample Drop approved for ${soc.name} (₹30/flat). Dispatched with morning milk wave!`)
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
        <div className="flex items-center gap-2">
          <Badge className="bg-indigo-600 text-white font-mono text-xs">
            Web Booking: ACTIVE
          </Badge>
          <Badge variant="outline" className="text-xs text-emerald-700 bg-emerald-50">
            NDR Shield: 3-Sec
          </Badge>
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
                    {webOrders.map((ord) => (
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
                              onClick={() => handlePackOrder(ord.id)}
                              className="h-7 text-[11px] bg-brand text-brand-foreground hover:bg-brand/90 gap-1"
                            >
                              <Package className="w-3 h-3" /> Pack & AWB
                            </Button>
                          )}
                          {ord.fulfillmentStatus === "Ready for Dispatch" && (
                            <Button
                              size="sm"
                              onClick={() => handleDispatchOrder(ord.id)}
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
                {channels.map((ch) => (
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
                {societies.map((soc) => (
                  <div key={soc.id} className="p-4 rounded-xl border bg-card/60 flex flex-col justify-between space-y-3">
                    <div>
                      <div className="font-bold text-sm text-foreground">{soc.name}</div>
                      <div className="flex items-center gap-2 text-xs mt-1">
                        <Badge variant="secondary" className="font-mono text-[10px]">{soc.flats} Flats</Badge>
                        <Badge className="bg-emerald-600 text-white text-[10px]">{soc.avgFlatValue}</Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-2">
                        {soc.demographic}
                      </p>
                    </div>

                    <div className="p-2.5 bg-muted/40 rounded-lg space-y-1 text-xs">
                      <div className="flex items-center justify-between text-[11px] text-indigo-800 font-semibold">
                        <span className="flex items-center gap-1"><Timer className="w-3.5 h-3.5 text-indigo-600" /> Society Group-Buy</span>
                      </div>
                      <div className="text-[11px] font-medium text-foreground">{soc.groupBuyStatus}</div>
                    </div>

                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleLaunchSampleDrop(soc)}
                        className="flex-1 text-[11px] h-8 bg-indigo-600 hover:bg-indigo-700 text-white"
                      >
                        <Gift className="w-3 h-3 mr-1" /> Doorstep Drop (₹30)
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
                        {ndrDisputes.map((ndr) => (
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
