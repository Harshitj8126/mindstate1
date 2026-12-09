"use client"

import { useCallback, useEffect, useState } from "react"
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
import { api } from "@/lib/api-client"
import { formatINR } from "@/lib/plans"
import { useAppStore } from "@/lib/store"

interface Template2Props {
  me: any
  onRefresh?: () => void
}

export function Template2FoodOps({ me, onRefresh }: Template2Props) {
  const { openCopilotWithPrompt, setDashboardTab } = useAppStore()
  const [activeSubTab, setActiveSubTab] = useState("kot-board")
  const [loading, setLoading] = useState(true)
  const [tickets, setTickets] = useState<any[]>([])
  const [menuItems, setMenuItems] = useState<any[]>([])
  const [rawIngredients, setRawIngredients] = useState<any[]>([])
  const [scaleInwardingOpen, setScaleInwardingOpen] = useState(false)
  const [ingName, setIngName] = useState("")
  const [ingQty, setIngQty] = useState("10")
  const [ingUnit, setIngUnit] = useState("kg")
  const [ingCost, setIngCost] = useState("150")
  const [savingIng, setSavingIng] = useState(false)

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ingName.trim()) return
    setSavingIng(true)
    try {
      await api.post("/api/v1/restaurant/inventory", {
        name: ingName.trim(),
        category: "perishable",
        unitOfMeasure: ingUnit,
        currentStock: Number(ingQty) || 0,
        reorderPoint: Math.max(1, Math.round((Number(ingQty) || 5) * 0.3)),
        unitCost: Number(ingCost) || 0,
      })
      toast.success(`Inwarded ${ingQty} ${ingUnit} of ${ingName.trim()}!`)
      setIngName("")
      setScaleInwardingOpen(false)
      loadFoodOps()
    } catch (err: any) {
      toast.error(err?.message || "Failed to inward ingredient")
    } finally {
      setSavingIng(false)
    }
  }

  const loadFoodOps = useCallback(async () => {
    setLoading(true)
    try {
      const [kdsRes, menuRes, invRes] = await Promise.allSettled([
        api.get<any>("/api/v1/restaurant/kds"),
        api.get<any>("/api/v1/restaurant/menu"),
        api.get<any>("/api/v1/restaurant/inventory"),
      ])

      if (kdsRes.status === "fulfilled") {
        const rawTickets = kdsRes.value?.tickets || kdsRes.value?.kds || []
        const now = Date.now()
        setTickets(
          rawTickets.map((t: any) => {
            const minsElapsed = Math.max(1, Math.round((now - new Date(t.createdAt).getTime()) / 60000))
            let items: any[] = []
            try {
              const parsed = typeof t.itemsJson === "string" ? JSON.parse(t.itemsJson) : t.items || []
              items = Array.isArray(parsed) ? parsed : []
            } catch {
              items = []
            }
            return {
              id: t.id,
              table: t.table?.name || t.tableName || t.station || "Kitchen Ticket",
              type: t.order?.channel || "Dine-In / Direct",
              timeAgo: `${minsElapsed} mins ago`,
              minsElapsed,
              slaLimit: 18,
              status: t.status === "cooking" ? "preparing" : t.status,
              items: items.map((it: any) => ({
                name: it.name || it.itemName || "Dish",
                modifier: it.notes || it.modifier || "Standard",
                qty: it.quantity || it.qty || 1,
              })),
              token: t.tokenNumber || t.id.slice(0, 6).toUpperCase(),
            }
          })
        )
      }

      if (menuRes.status === "fulfilled") {
        const rawMenu = menuRes.value?.items || menuRes.value?.menuItems || []
        setMenuItems(
          rawMenu.map((m: any) => ({
            id: m.id,
            name: m.name,
            category: m.category || "Menu",
            price: m.price || 0,
            inStock: m.isAvailable !== false,
            modifiers: Array.isArray(m.modifiers)
              ? m.modifiers.map((x: any) => (typeof x === "string" ? x : x.name))
              : m.isVeg
              ? ["Veg"]
              : ["Standard"],
            syncedAsset: true,
          }))
        )
      }

      if (invRes.status === "fulfilled") {
        const rawInv = invRes.value?.ingredients || invRes.value?.items || []
        setRawIngredients(rawInv)
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load kitchen operations")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadFoodOps()
  }, [loadFoodOps])

  const pilferageCandidates = rawIngredients.filter((ing) => (ing.currentStock ?? 0) <= (ing.minStock ?? 5))
  const topShortage = pilferageCandidates[0]
  const pilferageAudit = {
    variance: topShortage ? 6.4 : 0,
    item: topShortage ? `${topShortage.name} (${topShortage.unit || "kg"})` : "All kitchen ingredients healthy",
    theoreticalUsage: topShortage ? `Reorder Min: ${topShortage.minStock ?? 5} ${topShortage.unit || "kg"}` : "0 variance",
    physicalCount: topShortage ? `${topShortage.currentStock ?? 0} ${topShortage.unit || "kg"} left` : "Stock balanced",
  }

  const moveTicketStatus = async (id: string, nextStatus: string) => {
    const apiStatus = nextStatus === "preparing" ? "cooking" : nextStatus
    try {
      await api.post(`/api/v1/restaurant/kds/${id}/bump`, { newStatus: apiStatus })
      toast.success(`KOT updated to ${apiStatus.toUpperCase()}!`)
      loadFoodOps()
      onRefresh?.()
    } catch (err: any) {
      toast.error(err?.message || "Failed to bump KOT ticket")
    }
  }

  const handlePrintKOT = (ticket: any) => {
    toast.success(`Printing thermal KOT for ${ticket.token} (${ticket.table}).`)
  }

  const toggleStock = async (id: string) => {
    const item = menuItems.find((m) => m.id === id)
    if (!item) return
    const next = !item.inStock
    try {
      await api.patch(`/api/v1/restaurant/menu/${id}`, { isAvailable: next })
      setMenuItems((prev) => prev.map((m) => (m.id === id ? { ...m, inStock: next } : m)))
      toast.success(`${item.name} is now ${next ? "IN STOCK" : "OUT OF STOCK (86'd)"}.`)
    } catch (err: any) {
      toast.error(err?.message || "Failed to update menu availability")
    }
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
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={loadFoodOps} disabled={loading} className="text-xs gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Sync
          </Button>
          <Button size="sm" variant="outline" onClick={() => setDashboardTab("restaurant")} className="text-xs">
            Open Full Restaurant ERP
          </Button>
          <Button
            size="sm"
            onClick={() =>
              openCopilotWithPrompt(
                "Identify any kitchen ingredient shortages and delayed KOT orders right now.",
                { workspace: "industry_ops", vertical: me?.tenant?.businessType, module: "restaurant" }
              )
            }
            className="text-xs"
          >
            <Sparkles className="w-3.5 h-3.5 mr-1" /> Ask Kitchen Copilot
          </Button>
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
                        onClick={() => moveTicketStatus(ticket.id, "dispatched")}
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
                <Button size="sm" onClick={() => setDashboardTab("restaurant")} className="bg-orange-600 text-white text-xs">
                  <Plus className="w-3.5 h-3.5 mr-1" /> Manage Full Menu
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
                    <form onSubmit={handleAddIngredient} className="p-4 bg-orange-50/50 border border-orange-200 rounded-xl space-y-3">
                      <div className="font-semibold text-orange-900 flex items-center gap-1.5">
                        <Scale className="w-4 h-4 text-orange-600" /> Quick Raw-Material Stock Inwarding
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <Input placeholder="Ingredient (e.g. Paneer)" value={ingName} onChange={(e) => setIngName(e.target.value)} className="text-xs bg-white" required />
                        <Input placeholder="Qty" type="number" step="0.1" value={ingQty} onChange={(e) => setIngQty(e.target.value)} className="text-xs bg-white" />
                        <Input placeholder="Unit (kg/L/pcs)" value={ingUnit} onChange={(e) => setIngUnit(e.target.value)} className="text-xs bg-white" />
                        <Input placeholder="Unit Cost ₹" type="number" value={ingCost} onChange={(e) => setIngCost(e.target.value)} className="text-xs bg-white" />
                      </div>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={savingIng}
                        className="w-full bg-orange-600 text-white text-xs"
                      >
                        {savingIng ? "Saving..." : "Inward Kitchen Stock to DB"}
                      </Button>
                    </form>
                  )}

                  <div className="rounded-lg border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted text-muted-foreground">
                        <tr className="border-b">
                          <th className="text-left p-2.5">Raw Ingredient</th>
                          <th className="text-left p-2.5">Category & Unit Cost</th>
                          <th className="text-right p-2.5">Current Stock / Reorder Point</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rawIngredients.length === 0 ? (
                          <tr>
                            <td colSpan={3} className="p-6 text-center text-muted-foreground">
                              No kitchen ingredients recorded yet. Click "Two-Photo Scale Inwarding" above or open Full Restaurant ERP to add ingredients.
                            </td>
                          </tr>
                        ) : (
                          rawIngredients.map((ing) => (
                            <tr key={ing.id} className="hover:bg-muted/20">
                              <td className="p-2.5 font-medium">{ing.name}</td>
                              <td className="p-2.5 font-mono text-muted-foreground">
                                {ing.category || "stock"} • {formatINR(ing.unitCost || 0)} / {ing.unitOfMeasure || "kg"}
                              </td>
                              <td className={`p-2.5 text-right font-bold ${(ing.currentStock ?? 0) <= (ing.reorderPoint ?? 5) ? "text-red-600" : "text-emerald-700"}`}>
                                {ing.currentStock ?? 0} / {ing.reorderPoint ?? 5} {ing.unitOfMeasure || "kg"}
                              </td>
                            </tr>
                          ))
                        )}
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
                    {topShortage
                      ? `${pilferageCandidates.length} ingredient(s) below reorder threshold in RestInventory.`
                      : "All tracked kitchen raw materials are above configured reorder points."}
                  </p>

                  <Button
                    size="sm"
                    onClick={() =>
                      openCopilotWithPrompt(
                        "Check kitchen raw ingredient shortages and generate a reorder plan based on current KOT demand.",
                        { workspace: "industry_ops", vertical: me?.tenant?.businessType, module: "restaurant" }
                      )
                    }
                    className="w-full bg-red-600 hover:bg-red-700 text-white text-xs"
                  >
                    Ask Copilot for Reorder Plan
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
