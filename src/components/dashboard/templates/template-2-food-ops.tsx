"use client"

import { useState } from "react"
import {
  UtensilsCrossed,
  Printer,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Layers,
  ChefHat,
  Flame,
  Scale,
  Camera,
  RefreshCw,
  Plus,
  Eye,
  Check,
  X,
  Sparkles
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Switch } from "@/components/ui/switch"
import { toast } from "sonner"
import { formatINR } from "@/lib/plans"

interface Template2Props {
  me: any
  onRefresh?: () => void
}

export function Template2FoodOps({ me, onRefresh }: Template2Props) {
  const [activeSubTab, setActiveSubTab] = useState("kot-board")

  // ─── Sub-Tab A: Live KOT Board ─────────────────────────────────────────────
  const [tickets, setTickets] = useState<any[]>([
    {
      id: "KOT-101",
      table: "Table 4 (Dine-in)",
      type: "Dine-In",
      timeAgo: "4 mins ago",
      minsElapsed: 4,
      slaLimit: 18,
      status: "preparing",
      items: [
        { name: "Paneer Butter Masala", modifier: "Regular / Full", qty: 1 },
        { name: "Butter Naan", modifier: "Crispy", qty: 3 },
      ],
      token: "T-04",
    },
    {
      id: "KOT-102",
      table: "Lodha Park (Flat 902)",
      type: "RWA Direct (0% Comm)",
      timeAgo: "14 mins ago",
      minsElapsed: 14,
      slaLimit: 18,
      status: "preparing",
      items: [
        { name: "Veg Hakka Noodles", modifier: "Jain Style (No Onion/Garlic)", qty: 2 },
        { name: "Paneer Chilli Dry", modifier: "Spicy", qty: 1 },
      ],
      token: "D-12",
    },
    {
      id: "KOT-103",
      table: "Takeaway Counter",
      type: "Takeaway",
      timeAgo: "2 mins ago",
      minsElapsed: 2,
      slaLimit: 18,
      status: "new",
      items: [
        { name: "Chocolate Truffle Cake (1kg)", modifier: "Eggless • Msg: 'Happy 10th Birthday Aarav'", qty: 1 },
      ],
      token: "C-01",
    },
    {
      id: "KOT-100",
      table: "Tower A (Flat 304)",
      type: "RWA Direct (0% Comm)",
      timeAgo: "21 mins ago",
      minsElapsed: 21,
      slaLimit: 18,
      status: "ready",
      items: [
        { name: "Dal Makhani", modifier: "Half Plate", qty: 1 },
        { name: "Jeera Rice", modifier: "Regular", qty: 1 },
      ],
      token: "D-09",
    },
  ])

  // ─── Sub-Tab B: Dynamic Menu State ─────────────────────────────────────────
  const [menuItems, setMenuItems] = useState<any[]>([
    {
      id: "m1",
      name: "Paneer Butter Masala",
      category: "Main Course",
      price: 260,
      inStock: true,
      hasModifiers: true,
      modifiers: ["Half (₹160)", "Full (₹260)", "Jain Available"],
      syncedAsset: true,
    },
    {
      id: "m2",
      name: "Dal Makhani Slow-Cooked",
      category: "Main Course",
      price: 220,
      inStock: true,
      hasModifiers: true,
      modifiers: ["Half (₹140)", "Full (₹220)"],
      syncedAsset: true,
    },
    {
      id: "m3",
      name: "Chocolate Truffle Bakery Cake",
      category: "Bakery / Desserts",
      price: 650,
      inStock: true,
      hasModifiers: true,
      modifiers: ["0.5kg (₹400)", "1kg (₹650)", "Eggless Toggle", "Custom Message"],
      syncedAsset: true,
    },
    {
      id: "m4",
      name: "Kaju Katli Special",
      category: "Sweet Mart (Mithai)",
      price: 950,
      inStock: false, // 86'd
      hasModifiers: true,
      modifiers: ["250g (₹250)", "500g (₹490)", "1kg (₹950)"],
      syncedAsset: true,
    },
  ])

  // ─── Sub-Tab C: Recipe BOM & Scale Lock State ──────────────────────────────
  const [scaleInwardingOpen, setScaleInwardingOpen] = useState(false)
  const [pilferageAudit] = useState({
    time: "11:00 PM Daily Audit",
    itemsFlagged: 1,
    variance: 6.4, // > 5% triggers warning
    item: "Fresh Paneer (Dairy Batch P-12)",
    theoreticalUsage: "12.4 kg (from 62 KOT dishes)",
    physicalCount: "10.8 kg remaining",
    status: "PILFERAGE ALERT (>5% threshold exceeded)",
  })

  const moveTicketStatus = (id: string, nextStatus: string) => {
    setTickets((prev) =>
      prev.map((t) => (t.id === id ? { ...t, status: nextStatus } : t))
    )
    toast.success(`KOT ${id} moved to ${nextStatus.toUpperCase()}!`)
  }

  const handlePrintKOT = (ticket: any) => {
    toast.success(`Printing thermal KOT for ${ticket.token} (${ticket.table}). Sent to ESC/POS Kitchen Printer.`)
  }

  const toggleStock = (id: string) => {
    setMenuItems((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          const next = !item.inStock
          toast.success(`${item.name} is now ${next ? "IN STOCK" : "OUT OF STOCK (86'd)"}. Instantly synced to ASSET.`)
          return { ...item, inStock: next }
        }
        return item
      })
    )
  }

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 rounded-xl border bg-card/60 backdrop-blur shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-orange-500/10 text-orange-600 border-orange-500/30 font-semibold">
              Template 2: Kitchen, Menu & Recipe Food ERP
            </Badge>
            <Badge variant="secondary" className="text-xs">
              Vertical #2
            </Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">Kitchen & Restaurant Operations</h2>
          <p className="text-xs text-muted-foreground">
            Zero-commission RWA direct orders, Live KOT with 18m SLA timer, Dynamic Menu modifiers, and Recipe BOM pilferage control.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className="bg-orange-600 text-white font-mono text-xs">
            18-Min Prep SLA: ON
          </Badge>
          <Badge variant="outline" className="text-xs text-emerald-700 bg-emerald-50">
            0% Swiggy/Zomato Fee Direct Orders
          </Badge>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeSubTab} onValueChange={setActiveSubTab} className="space-y-4">
        <TabsList className="grid grid-cols-3 w-full md:w-[620px] bg-muted/60 p-1">
          <TabsTrigger value="kot-board" className="text-xs flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5" /> Sub-Tab A: Live KOT Board
          </TabsTrigger>
          <TabsTrigger value="dynamic-menu" className="text-xs flex items-center gap-1.5">
            <UtensilsCrossed className="w-3.5 h-3.5" /> Sub-Tab B: Dynamic Menu
          </TabsTrigger>
          <TabsTrigger value="recipe-bom" className="text-xs flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5" /> Sub-Tab C: Recipe BOM & Scale Lock
          </TabsTrigger>
        </TabsList>

        {/* ─── Sub-Tab A: Live KOT Board ───────────────────────────────────── */}
        <TabsContent value="kot-board" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Column 1: New / Pending */}
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-1 border-b">
                <span className="font-bold text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-500" /> New Orders (
                  {tickets.filter((t) => t.status === "new").length})
                </span>
              </div>
              {tickets
                .filter((t) => t.status === "new")
                .map((ticket) => (
                  <Card key={ticket.id} className="border-blue-500/40 shadow-sm">
                    <CardHeader className="p-3 pb-2 bg-blue-50/50">
                      <div className="flex items-center justify-between">
                        <Badge className="bg-blue-600 font-mono text-xs">{ticket.token}</Badge>
                        <span className="text-[10px] text-muted-foreground font-mono">{ticket.timeAgo}</span>
                      </div>
                      <CardTitle className="text-xs font-bold mt-1">{ticket.table}</CardTitle>
                      <div className="text-[10px] text-emerald-700 font-medium">{ticket.type}</div>
                    </CardHeader>
                    <CardContent className="p-3 pt-2 space-y-2 text-xs">
                      <div className="divide-y divide-dashed">
                        {ticket.items.map((it: any, idx: number) => (
                          <div key={idx} className="py-1">
                            <div className="font-semibold">{it.qty}x {it.name}</div>
                            <div className="text-[10px] text-muted-foreground">{it.modifier}</div>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2 pt-2 border-t">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handlePrintKOT(ticket)}
                          className="h-7 text-[10px] flex-1"
                        >
                          <Printer className="w-3 h-3 mr-1" /> KOT Print
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => moveTicketStatus(ticket.id, "preparing")}
                          className="h-7 text-[10px] bg-blue-600 text-white flex-1"
                        >
                          Start Cooking
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
            </div>

            {/* Column 2: Preparing (18m SLA Timer) */}
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-1 border-b">
                <span className="font-bold text-xs uppercase tracking-wider text-orange-600 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-orange-500" /> In Kitchen / Prep (
                  {tickets.filter((t) => t.status === "preparing").length})
                </span>
                <span className="text-[10px] text-muted-foreground">18m SLA Alert</span>
              </div>
              {tickets
                .filter((t) => t.status === "preparing")
                .map((ticket) => {
                  const isUrgent = ticket.minsElapsed >= 14
                  return (
                    <Card key={ticket.id} className={isUrgent ? "border-red-500 shadow-md" : "border-orange-500/40"}>
                      <CardHeader className={`p-3 pb-2 ${isUrgent ? "bg-red-50" : "bg-orange-50/50"}`}>
                        <div className="flex items-center justify-between">
                          <Badge className={isUrgent ? "bg-red-600" : "bg-orange-600"}>{ticket.token}</Badge>
                          <Badge variant="outline" className={`font-mono text-[10px] ${isUrgent ? "text-red-700 border-red-300 animate-pulse font-bold" : "text-orange-700"}`}>
                            {ticket.minsElapsed}m / {ticket.slaLimit}m SLA
                          </Badge>
                        </div>
                        <CardTitle className="text-xs font-bold mt-1">{ticket.table}</CardTitle>
                        <div className="text-[10px] text-emerald-700 font-medium">{ticket.type}</div>
                      </CardHeader>
                      <CardContent className="p-3 pt-2 space-y-2 text-xs">
                        <div className="divide-y divide-dashed">
                          {ticket.items.map((it: any, idx: number) => (
                            <div key={idx} className="py-1">
                              <div className="font-semibold">{it.qty}x {it.name}</div>
                              <div className="text-[10px] text-muted-foreground">{it.modifier}</div>
                            </div>
                          ))}
                        </div>
                        <div className="flex gap-2 pt-2 border-t">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handlePrintKOT(ticket)}
                            className="h-7 text-[10px] flex-1"
                          >
                            <Printer className="w-3 h-3 mr-1" /> Re-print
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => moveTicketStatus(ticket.id, "ready")}
                            className="h-7 text-[10px] bg-emerald-600 text-white flex-1"
                          >
                            Mark Ready
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  )
                })}
            </div>

            {/* Column 3: Ready / Dispatched */}
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-1 border-b">
                <span className="font-bold text-xs uppercase tracking-wider text-emerald-600 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Ready to Serve (
                  {tickets.filter((t) => t.status === "ready").length})
                </span>
              </div>
              {tickets
                .filter((t) => t.status === "ready")
                .map((ticket) => (
                  <Card key={ticket.id} className="border-emerald-500/40 bg-emerald-50/20">
                    <CardHeader className="p-3 pb-2 bg-emerald-50/60">
                      <div className="flex items-center justify-between">
                        <Badge className="bg-emerald-600">{ticket.token}</Badge>
                        <Badge variant="outline" className="text-[10px] text-emerald-800">Ready</Badge>
                      </div>
                      <CardTitle className="text-xs font-bold mt-1">{ticket.table}</CardTitle>
                      <div className="text-[10px] text-emerald-700 font-medium">{ticket.type}</div>
                    </CardHeader>
                    <CardContent className="p-3 pt-2 space-y-2 text-xs">
                      <div className="divide-y divide-dashed">
                        {ticket.items.map((it: any, idx: number) => (
                          <div key={idx} className="py-1">
                            <div className="font-semibold">{it.qty}x {it.name}</div>
                            <div className="text-[10px] text-muted-foreground">{it.modifier}</div>
                          </div>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        onClick={() => {
                          setTickets((prev) => prev.filter((t) => t.id !== ticket.id))
                          toast.success(`KOT ${ticket.id} Dispatched to customer! Gate pass notified.`)
                        }}
                        className="w-full h-7 text-[10px] bg-slate-800 text-white mt-2"
                      >
                        Handover / Out For Delivery
                      </Button>
                    </CardContent>
                  </Card>
                ))}
            </div>
          </div>
        </TabsContent>

        {/* ─── Sub-Tab B: Dynamic Menu ─────────────────────────────────────── */}
        <TabsContent value="dynamic-menu" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <UtensilsCrossed className="w-4 h-4 text-orange-600" /> Dynamic Menu & Instant 86'd Stock Toggle
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Toggle out-of-stock items instantly synced to ASSET. Configure Half/Full plates, Jain options, and custom cake weights.
                  </CardDescription>
                </div>
                <Button size="sm" className="bg-orange-600 text-white text-xs">
                  <Plus className="w-3.5 h-3.5 mr-1" /> Add Dish / Item
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left p-2.5">Dish / Bakery Item</th>
                      <th className="text-left p-2.5">Category</th>
                      <th className="text-left p-2.5">Portion Modifiers & Custom Fields</th>
                      <th className="text-right p-2.5">Base Price</th>
                      <th className="text-center p-2.5">Stock Status</th>
                      <th className="text-right p-2.5">ASSET Sync</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {menuItems.map((item) => (
                      <tr key={item.id} className="hover:bg-muted/20">
                        <td className="p-2.5 font-medium">
                          <span className={item.inStock ? "" : "line-through text-muted-foreground"}>
                            {item.name}
                          </span>
                        </td>
                        <td className="p-2.5 text-muted-foreground">{item.category}</td>
                        <td className="p-2.5">
                          <div className="flex flex-wrap gap-1">
                            {item.modifiers.map((m: string, idx: number) => (
                              <Badge key={idx} variant="outline" className="text-[10px] font-normal">
                                {m}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td className="p-2.5 text-right font-mono font-semibold">{formatINR(item.price)}</td>
                        <td className="p-2.5 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <Switch
                              checked={item.inStock}
                              onCheckedChange={() => toggleStock(item.id)}
                            />
                            <span className={item.inStock ? "text-emerald-600 font-semibold text-[11px]" : "text-red-500 font-semibold text-[11px]"}>
                              {item.inStock ? "Live" : "86'd"}
                            </span>
                          </div>
                        </td>
                        <td className="p-2.5 text-right">
                          <Badge variant="outline" className="text-[10px] bg-emerald-50 text-emerald-700">
                            Synced 1.5km
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab C: Recipe BOM & Scale Lock ───────────────────────────── */}
        <TabsContent value="recipe-bom" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <Scale className="w-4 h-4 text-orange-600" /> Recipe Raw-Material Bill of Materials (BOM)
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Auto-deducts exact grams/ml of raw ingredients per KOT dish ordered to compute real-time theoretical stock.
                      </CardDescription>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setScaleInwardingOpen(!scaleInwardingOpen)}
                      className="text-xs border-orange-500/30 text-orange-700 hover:bg-orange-50"
                    >
                      <Camera className="w-3.5 h-3.5 mr-1" /> Two-Photo Scale Inwarding
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  {scaleInwardingOpen && (
                    <div className="p-4 bg-orange-50/50 border border-orange-200 rounded-xl space-y-3">
                      <div className="font-semibold text-orange-900 flex items-center gap-1.5">
                        <Camera className="w-4 h-4 text-orange-600" /> Perishable Goods Receiving Scale Lock
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Staff must photograph: (1) Vendor crate on digital weigh scale, and (2) LED digital weight display before inwarding.
                      </p>
                      <div className="grid grid-cols-2 gap-3">
                        <div className="border-2 border-dashed border-orange-300 rounded-lg p-3 text-center bg-white cursor-pointer hover:bg-orange-50">
                          <Camera className="w-5 h-5 mx-auto text-orange-500 mb-1" />
                          <span className="text-[10px] font-medium">Photo 1: Crate on Scale</span>
                        </div>
                        <div className="border-2 border-dashed border-orange-300 rounded-lg p-3 text-center bg-white cursor-pointer hover:bg-orange-50">
                          <Camera className="w-5 h-5 mx-auto text-orange-500 mb-1" />
                          <span className="text-[10px] font-medium">Photo 2: LED Weight Close-up</span>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => {
                          toast.success("Scale photos validated by VLM OCR! 18.5kg Paneer recorded.")
                          setScaleInwardingOpen(false)
                        }}
                        className="w-full bg-orange-600 text-white text-xs"
                      >
                        Verify Scale Lock & Inward
                      </Button>
                    </div>
                  )}

                  <div className="rounded-lg border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted text-muted-foreground">
                        <tr className="border-b">
                          <th className="text-left p-2.5">Dish Name</th>
                          <th className="text-left p-2.5">Raw Material Recipe BOM Mapping</th>
                          <th className="text-right p-2.5">Today's Consumption</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        <tr className="hover:bg-muted/20">
                          <td className="p-2.5 font-medium">Paneer Butter Masala (Full)</td>
                          <td className="p-2.5">
                            <span className="font-mono text-muted-foreground">Paneer: 200g • Butter: 40g • Tomato Gravy: 150ml • Cream: 30ml</span>
                          </td>
                          <td className="p-2.5 text-right font-bold">42 Orders (8.4 kg paneer)</td>
                        </tr>
                        <tr className="hover:bg-muted/20">
                          <td className="p-2.5 font-medium">Dal Makhani (Full)</td>
                          <td className="p-2.5">
                            <span className="font-mono text-muted-foreground">Black Urad: 180g • Butter: 50g • Cream: 25ml</span>
                          </td>
                          <td className="p-2.5 text-right font-bold">28 Orders (5.04 kg dal)</td>
                        </tr>
                        <tr className="hover:bg-muted/20">
                          <td className="p-2.5 font-medium">Chocolate Truffle Cake (1kg)</td>
                          <td className="p-2.5">
                            <span className="font-mono text-muted-foreground">Cocoa: 120g • Dark Chocolate: 250g • Flour: 300g • Sugar: 200g</span>
                          </td>
                          <td className="p-2.5 text-right font-bold">6 Cakes (1.5 kg chocolate)</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Pilferage Audit Card */}
            <div>
              <Card className="border-red-500/30 bg-red-500/5 shadow-md">
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-red-600" /> 11:00 PM Pilferage Watchdog
                    </CardTitle>
                    <Badge className="bg-red-600 text-white text-[10px]">
                      {pilferageAudit.variance}% Variance
                    </Badge>
                  </div>
                  <CardDescription className="text-[11px] text-red-800">
                    Flags &gt;5% theoretical vs. physical stock pilferage.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs pt-2">
                  <div className="p-2.5 bg-white rounded-lg border border-red-200 space-y-1">
                    <div className="font-semibold text-red-900">{pilferageAudit.item}</div>
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span>Recipe Expected:</span>
                      <span className="font-mono font-medium">{pilferageAudit.theoreticalUsage}</span>
                    </div>
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span>Physical Balance:</span>
                      <span className="font-mono text-red-600 font-bold">{pilferageAudit.physicalCount}</span>
                    </div>
                  </div>

                  <p className="text-[11px] text-red-700">
                    Discrepancy of 1.6 kg unaccounted for between kitchen dispatch and physical stock ledger.
                  </p>

                  <Button
                    size="sm"
                    onClick={() => toast.success("Pilferage incident logged. Alert dispatched to owner's WhatsApp.")}
                    className="w-full bg-red-600 hover:bg-red-700 text-white text-xs"
                  >
                    Flag Kitchen Chef & Request Memo
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
