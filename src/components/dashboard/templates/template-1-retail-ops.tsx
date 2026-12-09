"use client"

import { useState, useEffect } from "react"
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
import { formatINR } from "@/lib/plans"

interface Template1Props {
  me: any
  onRefresh?: () => void
}

export function Template1RetailOps({ me, onRefresh }: Template1Props) {
  const [activeSubTab, setActiveSubTab] = useState("fast-pos")

  // ─── Sub-Tab A: Fast POS State ─────────────────────────────────────────────
  const [barcodeInput, setBarcodeInput] = useState("")
  const [weightKg, setWeightKg] = useState("1.0")
  const [isLooseWeight, setIsLooseWeight] = useState(false)
  const [customerKhata, setCustomerKhata] = useState(false)
  const [customerName, setCustomerName] = useState("Ramesh Patel (Tower B - 402)")
  const [saltUpgradeModal, setSaltUpgradeModal] = useState(false)
  const [suggestedSalt, setSuggestedSalt] = useState({
    original: "Paracetamol 500mg (Brand A) - ₹18/strip (12% margin)",
    substitute: "ParaSmart 500mg (Active Salt) - ₹38/strip (58% margin)",
    extraProfit: 42,
  })

  const [cart, setCart] = useState<any[]>([
    { id: "1", name: "Amul Taaza Milk 500ml", barcode: "8901262010053", qty: 2, price: 27, batch: "B2409", expiry: "2026-11-28", fefoLocked: true },
    { id: "2", name: "Tata Salt 1kg", barcode: "8901058852210", qty: 1, price: 28, batch: "TS881", expiry: "2027-05-15", fefoLocked: true },
    { id: "3", name: "Aashirvaad Shudh Chakki Atta 5kg", barcode: "8901725181222", qty: 1, price: 245, batch: "AS910", expiry: "2027-02-10", fefoLocked: true },
  ])

  // ─── Sub-Tab B: Vision Bill Scanner State ──────────────────────────────────
  const [scanning, setScanning] = useState(false)
  const [scannedBills, setScannedBills] = useState<any[]>([
    {
      id: "BILL-2026-1049",
      supplierName: "Metro Cash & Carry India",
      supplierGstin: "27AAACM1234F1Z8",
      invoiceNo: "INV/2026/9821",
      date: "2026-11-18",
      totalValue: 14250,
      freeScheme: "10+2 Free Scheme Applied",
      matchScore: 98,
      status: "Inwarded & GSTR-2B Verified",
    },
    {
      id: "BILL-2026-1033",
      supplierName: "Sun Pharma Distributors Ltd",
      supplierGstin: "27AAACS4412P1ZV",
      invoiceNo: "SP/PUN/4412",
      date: "2026-11-12",
      totalValue: 28400,
      freeScheme: "20+3 Bonus Pack",
      matchScore: 99,
      status: "Inwarded & FEFO Batched",
    },
  ])

  // ─── Sub-Tab C: Smart Stock Matrix State ───────────────────────────────────
  const [stockItems, setStockItems] = useState<any[]>([
    { id: "s1", name: "Dolo 650mg Strip", rack: "Rack A - Shelf 2", batch: "DL902", expiry: "2026-12-15", daysLeft: 22, stock: 45, status: "Critical Expiry", autoReturnReady: true },
    { id: "s2", name: "Cetrizine 10mg Strip", rack: "Rack B - Shelf 1", batch: "CZ104", expiry: "2027-01-10", daysLeft: 48, stock: 120, status: "Near Expiry (90-Day)", autoReturnReady: true },
    { id: "s3", name: "Amul Butter 100g", rack: "Chiller 1 - Tray B", batch: "AB332", expiry: "2026-12-05", daysLeft: 12, stock: 14, status: "Critical Expiry", autoReturnReady: false },
    { id: "s4", name: "Fortune Sunlite Oil 1L", rack: "Aisle 3 - Floor", batch: "FS009", expiry: "2027-08-30", daysLeft: 280, stock: 85, status: "Healthy Stock", autoReturnReady: false },
    { id: "s5", name: "Maggi 2-Minute Noodles 280g", rack: "Aisle 1 - Shelf 4", batch: "MG441", expiry: "2027-06-20", daysLeft: 210, stock: 160, status: "Healthy Stock", autoReturnReady: false },
  ])

  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0)

  const handleAddItemByBarcode = () => {
    if (!barcodeInput.trim()) {
      toast.error("Please enter or scan a barcode")
      return
    }
    const newItem = {
      id: String(Date.now()),
      name: isLooseWeight ? `Loose Item (${weightKg} kg)` : `Scanned SKU (${barcodeInput})`,
      barcode: barcodeInput,
      qty: isLooseWeight ? parseFloat(weightKg) || 1 : 1,
      price: isLooseWeight ? Math.round((parseFloat(weightKg) || 1) * 60) : 55,
      batch: `FEFO-${Math.floor(100 + Math.random() * 900)}`,
      expiry: "2027-04-10",
      fefoLocked: true,
    }
    setCart([newItem, ...cart])
    setBarcodeInput("")
    toast.success("Item added with FEFO Batch Lock!")
  }

  const handleSimulateScan = () => {
    setScanning(true)
    setTimeout(() => {
      setScanning(false)
      const newBill = {
        id: `BILL-${Date.now().toString().slice(-4)}`,
        supplierName: "Hindustan Unilever Distributor (HUL)",
        supplierGstin: "27AAACH1928K1ZZ",
        invoiceNo: `HUL/${Math.floor(1000 + Math.random() * 9000)}`,
        date: new Date().toISOString().slice(0, 10),
        totalValue: 18900,
        freeScheme: "Buy 12 Get 2 Free (12+2)",
        matchScore: 99.4,
        status: "Auto-Inwarded via Qwen2.5-VL OCR",
      }
      setScannedBills([newBill, ...scannedBills])
      toast.success("Distributor Bill Parsed & Inwarded with BGE-M3 SKU Resolution!")
    }, 1400)
  }

  const handleGenerateDebitNote = (item: any) => {
    toast.success(`90-Day Auto Return Debit Note generated for ${item.name} (${item.batch})! Sent to distributor.`)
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
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setSaltUpgradeModal(true)}
            className="text-xs border-amber-500/30 text-amber-600 hover:bg-amber-500/10"
          >
            <Sparkles className="w-3.5 h-3.5 mr-1" /> Salt Margin Upgrader
          </Button>
          <Badge className="bg-emerald-600 text-white font-mono text-xs">
            FEFO Lock: ACTIVE
          </Badge>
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

                    <Button onClick={handleAddItemByBarcode} className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0">
                      <Plus className="w-4 h-4 mr-1" /> Add Item
                    </Button>
                  </div>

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
                      onClick={() => {
                        toast.success(`Direct UPI Invoice Generated! Paid ${formatINR(cartTotal)}. UTR settled.`);
                        setCart([])
                      }}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                    >
                      <CreditCard className="w-4 h-4 mr-1.5" /> Instant Direct UPI / Cash Checkout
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
              {/* Upload Zone */}
              <div
                onClick={handleSimulateScan}
                className="border-2 border-dashed border-emerald-500/30 hover:border-emerald-500/60 transition-colors rounded-xl p-8 text-center cursor-pointer bg-muted/10 hover:bg-muted/30"
              >
                <div className="w-12 h-12 rounded-full bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                  {scanning ? <RefreshCw className="w-6 h-6 animate-spin" /> : <UploadCloud className="w-6 h-6" />}
                </div>
                <div className="font-semibold text-sm">
                  {scanning ? "Qwen2.5-VL Extracting Multi-Column Bill..." : "Click or Drop Distributor Invoice (JPG/PNG/PDF)"}
                </div>
                <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                  Automatically extracts Supplier GSTIN, HSN codes, Batch No, Expiry, PTR/MRP, and 10+2 Free Schemes.
                </p>
                <Button size="sm" className="mt-3 bg-emerald-600 text-white text-xs" disabled={scanning}>
                  {scanning ? "Processing OCR..." : "Simulate Live Bill Upload"}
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
