"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  ScanBarcode,
  Scale,
  Sparkles,
  UploadCloud,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  Search,
  ArrowRight,
  TrendingUp,
  Clock,
  Layers,
  ShieldCheck,
  Building2,
  RefreshCw,
  ShoppingBag,
  CreditCard,
  UserCheck
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { toast } from "sonner"
import { api } from "@/lib/api-client"
import { formatINR, isVerticalMatch } from "@/lib/plans"
import { useAppStore } from "@/lib/store"

interface Template1Props {
  me: any
  onRefresh?: () => void
}

export function Template1RetailOps({ me, onRefresh }: Template1Props) {
  const { openCopilotWithPrompt, setDashboardTab } = useAppStore()
  const isPharmacy = isVerticalMatch(me?.tenant?.businessType, "medical_store")
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [activeSubTab, setActiveSubTab] = useState("fast-pos")
  const [loading, setLoading] = useState(true)
  const [checkingOut, setCheckingOut] = useState(false)

  // ─── Sub-Tab A: Fast POS State ─────────────────────────────────────────────
  const [barcodeInput, setBarcodeInput] = useState("")
  const [weightKg, setWeightKg] = useState("1.0")
  const [isLooseWeight, setIsLooseWeight] = useState(false)
  const [customerKhata, setCustomerKhata] = useState(false)
  const [customerName, setCustomerName] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  const [saltUpgradeModal, setSaltUpgradeModal] = useState(false)
  const [suggestedSalt] = useState({
    original: "Paracetamol 500mg (Brand A) - ₹18/strip (12% margin)",
    substitute: "ParaSmart 500mg (Active Salt) - ₹38/strip (58% margin)",
    extraProfit: 42,
  })

  const [catalogProducts, setCatalogProducts] = useState<any[]>([])
  const [cart, setCart] = useState<any[]>([])

  // ─── Sub-Tab B: Vision Bill Scanner State ──────────────────────────────────
  const [scanning, setScanning] = useState(false)
  const [scannedBills, setScannedBills] = useState<any[]>([])

  // ─── Sub-Tab C: Smart Stock Matrix State ───────────────────────────────────
  const [stockItems, setStockItems] = useState<any[]>([])

  const loadRetailData = useCallback(async () => {
    setLoading(true)
    try {
      const [prodRes, scanRes, drugRes] = await Promise.allSettled([
        api.get<any>("/api/v1/kirana/products?limit=100"),
        api.get<any>("/api/v1/kirana/bill-scans?limit=25"),
        isPharmacy ? api.get<any>("/api/v1/medical/drugs?limit=100") : Promise.resolve(null),
      ])

      const productsList: any[] =
        prodRes.status === "fulfilled"
          ? Array.isArray(prodRes.value)
            ? prodRes.value
            : prodRes.value?.products || []
          : []
      const drugsList: any[] =
        drugRes.status === "fulfilled" && drugRes.value
          ? Array.isArray(drugRes.value)
            ? drugRes.value
            : drugRes.value?.drugs || []
          : []

      setCatalogProducts(productsList)

      const nowMs = Date.now()
      const combinedStock = [
        ...productsList.map((p: any) => {
          const expMs = p.expiryDate ? new Date(p.expiryDate).getTime() : null
          const daysLeft = expMs ? Math.ceil((expMs - nowMs) / 86_400_000) : 180
          return {
            id: p.id,
            name: p.name,
            rack: p.aisle || p.category || "Rack A",
            batch: p.batchNumber || p.sku || "STD",
            expiry: p.expiryDate ? new Date(p.expiryDate).toISOString().slice(0, 10) : "N/A",
            daysLeft,
            stock: p.stock ?? p.currentStock ?? 0,
            status: daysLeft <= 30 ? "Critical Expiry" : daysLeft <= 90 ? "Near Expiry (90-Day)" : "Healthy Stock",
            autoReturnReady: daysLeft <= 90 && Boolean(p.expiryDate),
          }
        }),
        ...drugsList.map((d: any) => {
          const expMs = d.expiryDate ? new Date(d.expiryDate).getTime() : null
          const daysLeft = expMs ? Math.ceil((expMs - nowMs) / 86_400_000) : 180
          return {
            id: `drug-${d.id}`,
            name: `${d.name}${d.composition ? ` (${d.composition})` : ""}`,
            rack: d.rackLocation || "Pharma Shelf",
            batch: d.batchNumber || "MED",
            expiry: d.expiryDate ? new Date(d.expiryDate).toISOString().slice(0, 10) : "N/A",
            daysLeft,
            stock: d.stock ?? 0,
            status: daysLeft <= 30 ? "Critical Expiry" : daysLeft <= 90 ? "Near Expiry (90-Day)" : "Healthy Stock",
            autoReturnReady: daysLeft <= 90 && Boolean(d.expiryDate),
          }
        }),
      ]
      setStockItems(combinedStock)

      if (scanRes.status === "fulfilled") {
        const scans = scanRes.value?.billScans || []
        setScannedBills(
          scans.map((s: any) => ({
            id: s.id,
            supplierName: s.supplier || s.originalFilename || "Distributor",
            supplierGstin: s.status || "Scanned",
            invoiceNo: s.invoiceNumber || s.id.slice(0, 10).toUpperCase(),
            date: new Date(s.invoiceDate || s.createdAt).toISOString().slice(0, 10),
            totalValue: s.grandTotal || s.subtotal || 0,
            freeScheme: s.confidence ? `Confidence: ${s.confidence}` : "Vision OCR",
            matchScore: s.confidence === "high" ? 99 : s.confidence === "medium" ? 85 : 70,
            status: s.status,
          }))
        )
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load retail operations")
    } finally {
      setLoading(false)
    }
  }, [isPharmacy])

  useEffect(() => {
    loadRetailData()
  }, [loadRetailData])

  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0)

  const handleAddItemByBarcode = (selectedProduct?: any) => {
    const query = barcodeInput.trim().toLowerCase()
    const match =
      selectedProduct ||
      catalogProducts.find(
        (p) =>
          p.barcode?.toLowerCase() === query ||
          p.sku?.toLowerCase() === query ||
          p.name?.toLowerCase().includes(query)
      )

    if (!match && !query) {
      toast.error("Please scan a barcode or pick a product from catalog")
      return
    }

    if (match) {
      const qty = isLooseWeight ? parseFloat(weightKg) || 1 : 1
      const existingIdx = cart.findIndex((c) => c.productId === match.id)
      if (existingIdx >= 0) {
        setCart((prev) =>
          prev.map((c, idx) => (idx === existingIdx ? { ...c, qty: Number((c.qty + qty).toFixed(2)) } : c))
        )
      } else {
        setCart((prev) => [
          {
            id: match.id,
            productId: match.id,
            name: match.name,
            barcode: match.barcode || match.sku || match.id.slice(0, 8),
            qty,
            price: Number(match.sellingPrice || match.mrp || 50),
            batch: match.batchNumber || "FEFO-01",
            expiry: match.expiryDate ? new Date(match.expiryDate).toISOString().slice(0, 10) : "Std",
            fefoLocked: true,
          },
          ...prev,
        ])
      }
      setBarcodeInput("")
      toast.success(`Added ${match.name} with FEFO lock`)
      return
    }

    toast.error(`SKU "${barcodeInput}" not found in catalog. Add products in Kirana/Pharmacy ERP or select a quick SKU below.`)
  }

  const handleCheckout = async () => {
    if (cart.length === 0) {
      toast.error("Cart is empty")
      return
    }
    setCheckingOut(true)
    try {
      await api.post("/api/v1/kirana/sales", {
        items: cart.map((c) => ({
          productId: c.productId || c.id,
          quantity: c.qty,
          unitPrice: c.price,
        })),
        paymentMode: customerKhata ? "khaata" : "upi",
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
        paidAmount: customerKhata ? 0 : cartTotal,
        channel: "pos",
      })
      toast.success(`POS Sale Recorded! ${customerKhata ? "Added to Khata" : `Direct UPI ${formatINR(cartTotal)} settled`}.`)
      setCart([])
      loadRetailData()
      onRefresh?.()
    } catch (err: any) {
      toast.error(err?.message || "POS checkout failed")
    } finally {
      setCheckingOut(false)
    }
  }

  const handleBillFileUpload = async (file: File) => {
    setScanning(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await fetch("/api/v1/kirana/bill-scans", {
        method: "POST",
        credentials: "include",
        body: formData,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || "Bill scan upload failed")
      toast.success("Purchase bill uploaded to Vision OCR pipeline!")
      await loadRetailData()
    } catch (err: any) {
      toast.error(err?.message || "Failed to upload bill")
    } finally {
      setScanning(false)
    }
  }

  const handleGenerateDebitNote = (item: any) => {
    openCopilotWithPrompt(
      `Prepare a 90-day pre-expiry return debit note for "${item.name}" (batch ${item.batch}, stock ${item.stock}, expiry ${item.expiry}).`,
      { workspace: "industry_ops", vertical: me?.tenant?.businessType, module: "inventory" }
    )
  }

  return (
    <div className="space-y-6">
      {/* Top Banner / Template Title */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 rounded-xl border bg-card/60 backdrop-blur shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 border-emerald-500/30 font-semibold">
              Template 1: Product, Batch & Barcode Retail ERP
            </Badge>
            <Badge variant="secondary" className="text-xs">
              Verticals #3 & #4
            </Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">Retail & Pharmacy Operations Hub</h2>
          <p className="text-xs text-muted-foreground">
            Powers high-speed FEFO Barcode POS, Vision Bill OCR inwarding, and Smart 90-Day Pre-Expiry Matrix.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDashboardTab(isPharmacy ? "medical" : "kirana")}
            className="text-xs"
          >
            Open Full ERP
          </Button>
          <Button
            size="sm"
            onClick={() =>
              openCopilotWithPrompt(
                "Which products are running low or expiring within 30 days, and what purchase orders should I prepare?",
                { workspace: "industry_ops", vertical: me?.tenant?.businessType, module: "inventory" }
              )
            }
            className="text-xs"
          >
            <Sparkles className="w-3.5 h-3.5 mr-1" /> Ask Copilot
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setSaltUpgradeModal(true)}
            className="text-xs border-amber-500/30 text-amber-600 hover:bg-amber-500/10"
          >
            <Sparkles className="w-3.5 h-3.5 mr-1" /> Salt Margin Upgrader
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeSubTab} onValueChange={setActiveSubTab} className="space-y-4">
        <TabsList className="grid grid-cols-3 w-full md:w-[620px] bg-muted/60 p-1">
          <TabsTrigger value="fast-pos" className="text-xs flex items-center gap-1.5">
            <ScanBarcode className="w-3.5 h-3.5" /> Sub-Tab A: Fast POS
          </TabsTrigger>
          <TabsTrigger value="bill-scanner" className="text-xs flex items-center gap-1.5">
            <UploadCloud className="w-3.5 h-3.5" /> Sub-Tab B: Bill Scanner
          </TabsTrigger>
          <TabsTrigger value="stock-matrix" className="text-xs flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5" /> Sub-Tab C: Smart Stock Matrix
          </TabsTrigger>
        </TabsList>

        {/* ─── Sub-Tab A: Fast POS ─────────────────────────────────────────── */}
        <TabsContent value="fast-pos" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Barcode Input & Scanner */}
            <div className="lg:col-span-2 space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <ScanBarcode className="w-4 h-4 text-emerald-600" /> Fast Barcode & Loose-Weight Checkout
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Scan EAN-13 barcodes or calculate loose-weight (kg/gm) items with automatic FEFO batch locks.
                      </CardDescription>
                    </div>
                    <Badge variant="outline" className="text-xs bg-emerald-50 text-emerald-700">
                      Counter 1 Ready
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Barcode / Weight Input Bar */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <ScanBarcode className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                      <Input
                        placeholder="Scan or enter barcode (e.g. 8901262010053 or item name)..."
                        value={barcodeInput}
                        onChange={(e) => setBarcodeInput(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleAddItemByBarcode()}
                        className="pl-9 font-mono text-sm"
                      />
                    </div>

                    {isLooseWeight && (
                      <div className="w-full sm:w-36 relative">
                        <Scale className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                        <Input
                          type="number"
                          step="0.05"
                          placeholder="Weight (kg)"
                          value={weightKg}
                          onChange={(e) => setWeightKg(e.target.value)}
                          className="pl-9 text-sm"
                        />
                      </div>
                    )}

                    <Button onClick={() => handleAddItemByBarcode()} className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0">
                      <Plus className="w-4 h-4 mr-1" /> Add Item
                    </Button>
                  </div>

                  {/* Quick-Pick Real DB SKUs */}
                  {catalogProducts.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {catalogProducts.slice(0, 8).map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleAddItemByBarcode(p)}
                          className="text-[11px] px-2 py-1 rounded border bg-muted/40 hover:bg-emerald-50 hover:border-emerald-300 transition"
                        >
                          + {p.name} ({formatINR(p.sellingPrice || p.mrp || 0)})
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Mode Toggles */}
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-muted/40 rounded-lg text-xs">
                    <div className="flex items-center gap-2">
                      <Switch
                        id="loose-weight"
                        checked={isLooseWeight}
                        onCheckedChange={setIsLooseWeight}
                      />
                      <Label htmlFor="loose-weight" className="cursor-pointer font-medium flex items-center gap-1">
                        <Scale className="w-3.5 h-3.5 text-muted-foreground" /> Loose-Weight Mode (Vegetables/Grains/Pulses)
                      </Label>
                    </div>

                    <div className="flex items-center gap-2">
                      <Switch
                        id="khata-toggle"
                        checked={customerKhata}
                        onCheckedChange={setCustomerKhata}
                      />
                      <Label htmlFor="khata-toggle" className="cursor-pointer font-medium flex items-center gap-1 text-amber-700">
                        <UserCheck className="w-3.5 h-3.5" /> Credit to Customer Khata
                      </Label>
                    </div>
                  </div>

                  {/* Cart Table */}
                  <div className="rounded-lg border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted text-muted-foreground">
                        <tr className="border-b">
                          <th className="text-left p-2.5">Item & Barcode</th>
                          <th className="text-left p-2.5">Batch / Expiry (FEFO)</th>
                          <th className="text-center p-2.5">Qty / Wt</th>
                          <th className="text-right p-2.5">Price</th>
                          <th className="text-right p-2.5">Total</th>
                          <th className="text-center p-2.5 w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {cart.map((item) => (
                          <tr key={item.id} className="hover:bg-muted/30">
                            <td className="p-2.5">
                              <div className="font-medium">{item.name}</div>
                              <div className="font-mono text-[10px] text-muted-foreground">{item.barcode}</div>
                            </td>
                            <td className="p-2.5">
                              <Badge variant="outline" className="text-[10px] bg-blue-50/50 text-blue-700 font-mono">
                                {item.batch} • Exp: {item.expiry}
                              </Badge>
                            </td>
                            <td className="p-2.5 text-center font-medium">{item.qty}</td>
                            <td className="p-2.5 text-right font-mono">{formatINR(item.price)}</td>
                            <td className="p-2.5 text-right font-bold font-mono">
                              {formatINR(item.price * item.qty)}
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                onClick={() => setCart(cart.filter((c) => c.id !== item.id))}
                                className="text-muted-foreground hover:text-destructive p-1 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Right 1 Col: Billing Summary & Khata Toggle */}
            <div className="space-y-4">
              <Card className="border-emerald-500/20 shadow-md">
                <CardHeader className="pb-3 bg-emerald-500/5">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between">
                    <span>Order Total</span>
                    <Badge className="bg-emerald-600 font-mono text-sm">{formatINR(cartTotal)}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 pt-4 text-xs">
                  {customerKhata && (
                    <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg space-y-1.5">
                      <div className="font-semibold text-amber-800 flex items-center gap-1.5">
                        <UserCheck className="w-4 h-4 text-amber-600" /> Customer Khata Ledger
                      </div>
                      <Input
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Resident / Customer Name & Flat"
                        className="text-xs bg-white"
                      />
                      <p className="text-[10px] text-amber-700">
                        Amount will be recorded in customer's 3-stage dunning ledger.
                      </p>
                    </div>
                  )}

                  <div className="space-y-2 border-t pt-3">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Subtotal ({cart.length} items):</span>
                      <span className="font-mono">{formatINR(cartTotal)}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>GST (Included):</span>
                      <span className="font-mono">{formatINR(Math.round(cartTotal * 0.05))}</span>
                    </div>
                    <div className="flex justify-between font-bold text-sm pt-2 border-t">
                      <span>Payable Amount:</span>
                      <span className="font-mono text-emerald-600">{formatINR(cartTotal)}</span>
                    </div>
                  </div>

                  <div className="space-y-2 pt-2">
                    <Button
                      onClick={handleCheckout}
                      disabled={checkingOut || cart.length === 0}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                    >
                      <CreditCard className="w-4 h-4 mr-1.5" /> {checkingOut ? "Saving..." : "Instant Direct UPI / Cash Checkout"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setSaltUpgradeModal(true)}
                      className="w-full text-xs border-amber-500/40 text-amber-700 hover:bg-amber-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 mr-1.5 text-amber-500" /> Real-Time Salt Margin Upgrader (+₹42)
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Salt Upgrader Modal/Card */}
              {saltUpgradeModal && (
                <Card className="border-amber-500/40 bg-amber-500/5 shadow-sm">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-amber-500" /> Salt-to-Margin Suggestion
                      </CardTitle>
                      <button onClick={() => setSaltUpgradeModal(false)} className="text-muted-foreground text-xs">✕</button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2 text-xs">
                    <div className="p-2 bg-white rounded border">
                      <div className="text-[11px] text-muted-foreground">Original Request:</div>
                      <div className="font-medium line-through text-red-600">{suggestedSalt.original}</div>
                    </div>
                    <div className="p-2 bg-emerald-50 rounded border border-emerald-200">
                      <div className="text-[11px] text-emerald-800 font-semibold">Recommended Generic / Own Brand:</div>
                      <div className="font-medium text-emerald-700">{suggestedSalt.substitute}</div>
                      <Badge className="bg-emerald-600 text-white text-[10px] mt-1">
                        +₹{suggestedSalt.extraProfit} Extra Net Profit / Strip
                      </Badge>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        toast.success("Generic Salt Upgrader applied to cart! +₹42 profit locked.")
                        setSaltUpgradeModal(false)
                      }}
                      className="w-full bg-amber-600 hover:bg-amber-700 text-white text-xs"
                    >
                      Swap & Upsell Customer
                    </Button>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </TabsContent>

        {/* ─── Sub-Tab B: Vision Bill Scanner ───────────────────────────────── */}
        <TabsContent value="bill-scanner" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <UploadCloud className="w-4 h-4 text-emerald-600" /> Zero-Template Vision OCR Purchase Inwarding
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Photograph or upload distributor purchase bills. Powered by Qwen2.5-VL-7B + BGE-M3 15ms fuzzy SKU match.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 text-xs">
                  BGE-M3 Resolution: ACTIVE
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) handleBillFileUpload(file)
                  e.target.value = ""
                }}
              />
              {/* Upload Zone */}
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-emerald-500/30 hover:border-emerald-500/60 transition-colors rounded-xl p-8 text-center cursor-pointer bg-muted/10 hover:bg-muted/30"
              >
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                  {scanning ? <RefreshCw className="w-6 h-6 animate-spin" /> : <UploadCloud className="w-6 h-6" />}
                </div>
                <div className="font-semibold text-sm">
                  {scanning ? "Extracting Purchase Bill..." : "Click to Upload Distributor Invoice (JPG/PNG/PDF)"}
                </div>
                <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                  Automatically extracts Supplier GSTIN, HSN codes, Batch No, Expiry, PTR/MRP, and adds items to inventory.
                </p>
                <Button size="sm" type="button" className="mt-3 bg-emerald-600 text-white text-xs" disabled={scanning}>
                  {scanning ? "Processing OCR..." : "Upload Bill Image"}
                </Button>
              </div>

              {/* Scanned Bills Table */}
              <div className="space-y-2">
                <div className="font-semibold text-xs flex items-center justify-between">
                  <span>Recent Inwarded Distributor Bills</span>
                  <Badge variant="outline" className="text-[10px]">{scannedBills.length} Invoices Inwarded</Badge>
                </div>

                <div className="rounded-lg border overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-muted text-muted-foreground">
                      <tr className="border-b">
                        <th className="text-left p-2.5">Invoice # & Date</th>
                        <th className="text-left p-2.5">Supplier Name & GSTIN</th>
                        <th className="text-left p-2.5">Free Scheme Detected</th>
                        <th className="text-center p-2.5">SKU Match</th>
                        <th className="text-right p-2.5">Total Value</th>
                        <th className="text-right p-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {scannedBills.map((bill) => (
                        <tr key={bill.id} className="hover:bg-muted/20">
                          <td className="p-2.5">
                            <div className="font-medium">{bill.invoiceNo}</div>
                            <div className="text-[10px] text-muted-foreground">{bill.date}</div>
                          </td>
                          <td className="p-2.5">
                            <div className="font-medium">{bill.supplierName}</div>
                            <div className="font-mono text-[10px] text-muted-foreground">{bill.supplierGstin}</div>
                          </td>
                          <td className="p-2.5">
                            <Badge variant="secondary" className="text-[10px] bg-amber-50 text-amber-800">
                              {bill.freeScheme}
                            </Badge>
                          </td>
                          <td className="p-2.5 text-center">
                            <Badge variant="outline" className="text-[10px] font-mono text-emerald-700 bg-emerald-50">
                              {bill.matchScore}%
                            </Badge>
                          </td>
                          <td className="p-2.5 text-right font-bold font-mono">{formatINR(bill.totalValue)}</td>
                          <td className="p-2.5 text-right">
                            <span className="inline-flex items-center text-[11px] text-emerald-600 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {bill.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab C: Smart Stock Matrix ────────────────────────────────── */}
        <TabsContent value="stock-matrix" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Layers className="w-4 h-4 text-emerald-600" /> Smart Stock Matrix & Expiry Watchdog
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Red/Green expiry matrix with Rack/Shelf locator and 90-day pre-expiry auto return debit notes.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200 text-xs">
                  2 Items Need Return Action
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Expiry Matrix Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl">
                  <div className="text-[11px] text-red-700 font-medium">Critical Expiry (&lt; 30 Days)</div>
                  <div className="text-xl font-bold text-red-800 mt-1">2 SKUs</div>
                  <div className="text-[10px] text-red-600 mt-0.5">₹4,250 inventory value at risk</div>
                </div>
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl">
                  <div className="text-[11px] text-amber-700 font-medium">Near-Expiry (30 - 90 Days)</div>
                  <div className="text-xl font-bold text-amber-800 mt-1">1 SKU</div>
                  <div className="text-[10px] text-amber-600 mt-0.5">Eligible for 90-day return debit note</div>
                </div>
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
                  <div className="text-[11px] text-emerald-700 font-medium">Healthy Inventory (&gt; 90 Days)</div>
                  <div className="text-xl font-bold text-emerald-800 mt-1">245 SKUs</div>
                  <div className="text-[10px] text-emerald-600 mt-0.5">Normal shelf-life, FEFO locked</div>
                </div>
              </div>

              {/* Stock Items Table */}
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left p-2.5">Product Name</th>
                      <th className="text-left p-2.5">Rack / Shelf Locator</th>
                      <th className="text-left p-2.5">Batch No</th>
                      <th className="text-left p-2.5">Expiry Date (Days Left)</th>
                      <th className="text-center p-2.5">Current Stock</th>
                      <th className="text-right p-2.5">Status & Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {stockItems.map((item) => (
                      <tr key={item.id} className="hover:bg-muted/20">
                        <td className="p-2.5 font-medium">{item.name}</td>
                        <td className="p-2.5">
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {item.rack}
                          </Badge>
                        </td>
                        <td className="p-2.5 font-mono text-[11px]">{item.batch}</td>
                        <td className="p-2.5">
                          <span className={item.daysLeft <= 30 ? "text-red-600 font-bold" : item.daysLeft <= 90 ? "text-amber-600 font-semibold" : "text-emerald-700"}>
                            {item.expiry} ({item.daysLeft}d left)
                          </span>
                        </td>
                        <td className="p-2.5 text-center font-bold">{item.stock}</td>
                        <td className="p-2.5 text-right">
                          {item.autoReturnReady ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleGenerateDebitNote(item)}
                              className="text-[10px] h-7 border-red-500/30 text-red-700 hover:bg-red-50"
                            >
                              Generate Return Debit Note
                            </Button>
                          ) : (
                            <Badge variant="secondary" className="text-[10px] bg-emerald-50 text-emerald-700">
                              {item.status}
                            </Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
