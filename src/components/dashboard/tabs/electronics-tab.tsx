"use client"

import { useEffect, useState, useRef } from "react"
import {
  Smartphone, Wrench, Shield, Plus, Trash2, Pencil, IndianRupee,
  CheckCircle2, XCircle, Clock, Phone, User, Package, Search,
  Tv, Laptop, Headphones, Camera, Gamepad2, Watch, Cable,
  AlertCircle, Calendar, Receipt, BadgeCheck, Activity,
  Settings, ChevronRight, Sparkles, RefreshCw, Upload, Loader2,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Constants ──────────────────────────────────────────────────────────────
const PRODUCT_CATEGORIES = [
  "Mobile", "Laptop", "TV", "Appliance", "Audio", "Camera", "Gaming", "Accessories", "General",
] as const

const CATEGORY_META: Record<string, { icon: any; color: string }> = {
  "Mobile": { icon: Smartphone, color: "bg-blue-100 text-blue-700" },
  "Laptop": { icon: Laptop, color: "bg-purple-100 text-purple-700" },
  "TV": { icon: Tv, color: "bg-amber-100 text-amber-700" },
  "Appliance": { icon: Package, color: "bg-emerald-100 text-emerald-700" },
  "Audio": { icon: Headphones, color: "bg-pink-100 text-pink-700" },
  "Camera": { icon: Camera, color: "bg-cyan-100 text-cyan-700" },
  "Gaming": { icon: Gamepad2, color: "bg-red-100 text-red-700" },
  "Accessories": { icon: Cable, color: "bg-gray-100 text-gray-700" },
  "General": { icon: Watch, color: "bg-slate-100 text-slate-700" },
}

const SALE_STATUS_META: Record<string, { label: string; color: string }> = {
  "sold": { label: "Sold", color: "bg-green-100 text-green-700" },
  "returned": { label: "Returned", color: "bg-red-100 text-red-700" },
  "exchanged": { label: "Exchanged", color: "bg-blue-100 text-blue-700" },
}

const SERVICE_TYPES: Record<string, { label: string; icon: any }> = {
  "repair": { label: "Repair", icon: Wrench },
  "installation": { label: "Installation", icon: Settings },
  "warranty_claim": { label: "Warranty Claim", icon: Shield },
  "amc_service": { label: "AMC Service", icon: RefreshCw },
  "general": { label: "General", icon: Activity },
}

const SERVICE_STATUS_META: Record<string, { label: string; color: string }> = {
  "pending": { label: "Pending", color: "bg-amber-100 text-amber-700" },
  "diagnosed": { label: "Diagnosed", color: "bg-blue-100 text-blue-700" },
  "in_progress": { label: "In Progress", color: "bg-indigo-100 text-indigo-700" },
  "completed": { label: "Completed", color: "bg-green-100 text-green-700" },
  "rejected": { label: "Rejected", color: "bg-red-100 text-red-700" },
  "escalated": { label: "Escalated", color: "bg-orange-100 text-orange-700" },
}

const SERVICE_PIPELINE = ["pending", "diagnosed", "in_progress", "completed"] as const

const PRIORITY_META: Record<string, { label: string; color: string }> = {
  "low": { label: "Low", color: "bg-gray-100 text-gray-700" },
  "normal": { label: "Normal", color: "bg-blue-100 text-blue-700" },
  "high": { label: "High", color: "bg-amber-100 text-amber-700" },
  "urgent": { label: "Urgent", color: "bg-red-100 text-red-700" },
}

// ─── Main Tab Component ─────────────────────────────────────────────────────
export function ElectronicsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [products, setProducts] = useState<any[]>([])
  const [sales, setSales] = useState<any[]>([])
  const [requests, setRequests] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const [productFilter, setProductFilter] = useState<string>("all")
  const [productSearch, setProductSearch] = useState<string>("")

  const [saleSearch, setSaleSearch] = useState<string>("")

  const [serviceStatusFilter, setServiceStatusFilter] = useState<string>("all")
  const [serviceSearch, setServiceSearch] = useState<string>("")

  const [warrantyPhone, setWarrantyPhone] = useState<string>("")
  const [warrantyResults, setWarrantyResults] = useState<any[] | null>(null)
  const [warrantySearching, setWarrantySearching] = useState(false)
  const [warrantyCardUploading, setWarrantyCardUploading] = useState(false)
  const [warrantyCardResult, setWarrantyCardResult] = useState<any | null>(null)
  const warrantyCardFileRef = useRef<HTMLInputElement | null>(null)

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/electronics/dashboard").then(setDashboard).catch(() => {})
    api.get<{ products: any[] }>("/api/v1/electronics/products").then((p) => setProducts(p.products || [])).catch(() => {})
    api.get<{ sales: any[] }>("/api/v1/electronics/sales").then((s) => setSales(s.sales || [])).catch(() => {})
    api.get<{ requests: any[] }>("/api/v1/electronics/service-requests").then((r) => setRequests(r.requests || [])).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading electronics after-sales dashboard…</div>

  const s = dashboard?.summary || {}

  // Filtered products
  const filteredProducts = products.filter((p) => {
    if (productFilter !== "all" && p.category !== productFilter) return false
    if (productSearch) {
      const q = productSearch.toLowerCase()
      const hay = `${p.name} ${p.brand} ${p.model || ""} ${p.category} ${p.description || ""}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const groupedProducts = PRODUCT_CATEGORIES
    .map((cat) => ({ category: cat, items: filteredProducts.filter((p) => p.category === cat) }))
    .filter((g) => g.items.length > 0)

  // Filtered sales
  const filteredSales = sales.filter((sale) => {
    if (saleSearch) {
      const q = saleSearch.toLowerCase()
      const hay = `${sale.customerName} ${sale.customerPhone} ${sale.invoiceNumber} ${sale.serialNumber || ""} ${sale.productName}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  // Filtered service requests
  const filteredRequests = requests.filter((r) => {
    if (serviceStatusFilter !== "all" && r.status !== serviceStatusFilter) return false
    if (serviceSearch) {
      const q = serviceSearch.toLowerCase()
      const hay = `${r.customerName} ${r.customerPhone} ${r.productBrand} ${r.productModel} ${r.serialNumber || ""} ${r.issueDescription} ${r.assignedTech || ""}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  // Warranty lookup
  const lookupWarranty = async () => {
    const phone = warrantyPhone.trim()
    if (!phone || phone.length < 4) {
      toast.error("Enter a valid phone number")
      return
    }
    setWarrantySearching(true)
    try {
      // Use the dedicated warranty-lookup route — it returns the live warranty
      // status of every purchase tied to this phone number.
      const res = await api.post<{ purchases: any[]; activeWarrantyCount: number; expiringSoonCount: number }>(
        "/api/v1/electronics/warranty-lookup",
        { customerPhone: phone },
      )
      setWarrantyResults(res.purchases || [])
      if ((res.purchases || []).length === 0) {
        toast.info("No purchases found for this phone number")
      } else {
        toast.success(`Found ${(res.purchases || []).length} purchase(s) · ${res.activeWarrantyCount} active warranty`)
      }
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setWarrantySearching(false)
    }
  }

  // Upload a warranty card image / scanned PDF → VLM OCR + structured extraction
  // + RAG indexing. The chatbot will then be able to answer warranty questions
  // from the OCR'd card text via RAG retrieval.
  const handleWarrantyCardUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !me.chatbot?.id) return
    setWarrantyCardUploading(true)
    setWarrantyCardResult(null)
    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("chatbotId", me.chatbot.id)
      const res = await api.upload<{
        document: { chunkCount: number; method: string; warnings?: string[] }
        warranty: any
      }>("/api/v1/documents/upload?structured=warranty", formData)
      toast.success(
        `Warranty card uploaded! · ${res.document?.chunkCount || 0} chunks indexed${
          res.warranty?.serialNumber ? ` · SN ${res.warranty.serialNumber}` : ""
        }${res.warranty?.linkedSaleId ? " · linked to sale" : ""}`,
      )
      if (res.document?.warnings?.length) {
        res.document.warnings.forEach((w) => toast.warning(w))
      }
      setWarrantyCardResult({ ...res.warranty, fileName: file.name })
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setWarrantyCardUploading(false)
      if (warrantyCardFileRef.current) warrantyCardFileRef.current.value = ""
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center gap-3">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
            <Smartphone className="w-5 h-5" />
          </div>
          <div>
            <div className="font-medium">Electronics After-Sales Operations</div>
            <div className="text-sm text-muted-foreground">Manage your product catalog, track sales with warranty periods, and handle service requests. The AI chatbot answers customers &quot;Is my Samsung TV still under warranty?&quot; by looking up their phone number.</div>
          </div>
        </CardContent>
      </Card>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Products" value={s.totalProducts || 0} icon={Package} accent />
        <StatCard label="Low Stock Alerts" value={s.lowStockCount || 0} icon={AlertCircle} />
        <StatCard label="Total Sales" value={s.totalSales || 0} icon={Receipt} />
        <StatCard label="Pending Service Requests" value={s.pendingServiceRequests || 0} icon={Wrench} />
      </div>

      {/* Secondary info cards */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand">
              <IndianRupee className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Total Revenue</div>
              <div className="text-xl font-bold">₹{((s.revenue || 0)).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-amber-100 text-amber-700">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Warranty Expiring (30 days)</div>
              <div className="text-xl font-bold">{s.warrantyExpiringCount || 0}</div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-emerald-100 text-emerald-700">
              <BadgeCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Inventory Value</div>
              <div className="text-xl font-bold">₹{((s.inventoryValue || 0)).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Warranty expiring alert */}
      {(s.warrantyExpiringCount > 0) && (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="p-4 flex items-center gap-3">
            <Shield className="w-5 h-5 text-amber-600" />
            <div className="text-sm">
              <span className="font-medium text-amber-800">{s.warrantyExpiringCount} sale(s) have warranty expiring within 30 days</span>
              <span className="text-muted-foreground"> — proactively offer AMC extensions or paid service contracts to retain customers.</span>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs defaultValue="products">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="products"><Package className="w-4 h-4 mr-2" /> Products ({products.length})</TabsTrigger>
          <TabsTrigger value="sales"><Receipt className="w-4 h-4 mr-2" /> Sales ({sales.length})</TabsTrigger>
          <TabsTrigger value="service"><Wrench className="w-4 h-4 mr-2" /> Service Requests ({requests.length})</TabsTrigger>
          <TabsTrigger value="warranty"><Shield className="w-4 h-4 mr-2" /> Warranty Lookup</TabsTrigger>
        </TabsList>

        {/* ─── Products tab ─────────────────────────────────────────────── */}
        <TabsContent value="products" className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={productFilter} onValueChange={setProductFilter}>
              <SelectTrigger className="w-48"><SelectValue placeholder="All categories" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {PRODUCT_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              placeholder="Search Samsung, Sony, Dell…"
              className="flex-1 max-w-xs"
            />
            <div className="ml-auto">
              <ProductDialog onSaved={loadAll} trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Product</Button>
              } />
            </div>
          </div>

          {products.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No products in catalog"
              desc={'Add products like Samsung 55" 4K TV, Sony WH-1000XM5 headphones, Dell XPS 13 laptop so the AI chatbot can answer stock + warranty queries.'}
            />
          ) : groupedProducts.length === 0 ? (
            <EmptyState icon={Package} title="No products match your filters" desc="Try a different category or search term." />
          ) : (
            <div className="space-y-6">
              {groupedProducts.map(({ category, items }) => {
                const meta = CATEGORY_META[category] || CATEGORY_META["General"]
                const Icon = meta.icon
                return (
                  <div key={category} className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className={cn("flex items-center justify-center w-7 h-7 rounded-lg", meta.color)}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <h3 className="font-semibold text-sm">{category}</h3>
                      <Badge variant="secondary" className="text-[10px]">{items.length}</Badge>
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {items.map((p) => (
                        <ProductCard key={p.id} product={p} onSaved={loadAll} />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Sales tab ────────────────────────────────────────────────── */}
        <TabsContent value="sales" className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <Input
              value={saleSearch}
              onChange={(e) => setSaleSearch(e.target.value)}
              placeholder="Search by customer, phone, invoice #, serial #…"
              className="flex-1 max-w-md"
            />
            <div className="ml-auto">
              <SaleDialog onSaved={loadAll} products={products} trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> New Sale</Button>
              } />
            </div>
          </div>

          {sales.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="No sales recorded yet"
              desc="Record sales to track warranty periods automatically. The AI chatbot can answer 'Is my Sony headphone still under warranty?' by looking up the customer's phone number."
            />
          ) : filteredSales.length === 0 ? (
            <EmptyState icon={Receipt} title="No sales match your search" desc="Try a different name, phone, or invoice number." />
          ) : (
            <div className="space-y-2">
              {filteredSales.map((sale) => (
                <SaleCard key={sale.id} sale={sale} onSaved={loadAll} />
              ))}
            </div>
          )}
        </TabsContent>

        {/* ─── Service Requests tab ────────────────────────────────────── */}
        <TabsContent value="service" className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={serviceStatusFilter} onValueChange={setServiceStatusFilter}>
              <SelectTrigger className="w-44"><SelectValue placeholder="All statuses" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="diagnosed">Diagnosed</SelectItem>
                <SelectItem value="in_progress">In Progress</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="escalated">Escalated</SelectItem>
              </SelectContent>
            </Select>
            <Input
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
              placeholder="Search customer, brand, model, serial #, issue…"
              className="flex-1 max-w-md"
            />
            <div className="ml-auto">
              <ServiceRequestDialog onSaved={loadAll} sales={sales} trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> New Service Request</Button>
              } />
            </div>
          </div>

          {requests.length === 0 ? (
            <EmptyState
              icon={Wrench}
              title="No service requests yet"
              desc="When a customer reports an issue (via WhatsApp or walk-in), log it here. The AI chatbot escalates complex complaints automatically."
            />
          ) : filteredRequests.length === 0 ? (
            <EmptyState icon={Wrench} title="No service requests match your filters" desc="Try a different status or search term." />
          ) : (
            <div className="space-y-2">
              {filteredRequests.map((r) => (
                <ServiceRequestCard key={r.id} request={r} onSaved={loadAll} />
              ))}
            </div>
          )}
        </TabsContent>

        {/* ─── Warranty Lookup tab ──────────────────────────────────────── */}
        <TabsContent value="warranty" className="space-y-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-2 mb-3">
                <Shield className="w-5 h-5 text-brand" />
                <div>
                  <div className="font-medium text-sm">Customer Warranty Lookup</div>
                  <div className="text-xs text-muted-foreground">When a customer calls about a product, search by their phone number to find all their purchases and current warranty status.</div>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Input
                  value={warrantyPhone}
                  onChange={(e) => setWarrantyPhone(e.target.value)}
                  placeholder="Enter customer phone — e.g. 9876543210 or +91 98765 43210"
                  className="flex-1 max-w-md"
                  onKeyDown={(e) => { if (e.key === "Enter") lookupWarranty() }}
                />
                <Button onClick={lookupWarranty} disabled={warrantySearching} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  {warrantySearching ? "Searching…" : <><Search className="w-4 h-4 mr-1" /> Lookup Warranty</>}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Warranty card OCR uploader */}
          <Card className="border-brand/20 bg-brand/5">
            <CardContent className="p-4">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-5 h-5 text-brand" />
                <div className="flex-1">
                  <div className="font-medium text-sm">Upload Warranty Card (VLM OCR)</div>
                  <div className="text-xs text-muted-foreground">Upload a photo or scanned PDF of a customer's warranty card. The VLM reads the customer name, product, serial number, purchase date and expiry — then indexes the text into your chatbot's knowledge base so it can answer &quot;is my Samsung TV still under warranty?&quot; via RAG.</div>
                </div>
              </div>
              <label className="cursor-pointer block">
                <div className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-brand/30 hover:border-brand/50 hover:bg-brand/5 rounded-lg p-6 transition-colors">
                  {warrantyCardUploading ? <Loader2 className="w-6 h-6 animate-spin text-brand" /> : <Upload className="w-6 h-6 text-brand" />}
                  <div className="text-sm font-medium">{warrantyCardUploading ? "OCR + indexing…" : "Click to upload warranty card"}</div>
                  <div className="text-xs text-muted-foreground">JPG, PNG, WebP, or scanned PDF · max 25 MB</div>
                </div>
                <input
                  ref={warrantyCardFileRef}
                  type="file"
                  className="hidden"
                  accept=".png,.jpg,.jpeg,.webp,.pdf"
                  onChange={handleWarrantyCardUpload}
                  disabled={warrantyCardUploading}
                />
              </label>
              {warrantyCardResult && (
                <div className="mt-3 p-3 rounded-lg border border-brand/30 bg-background">
                  <div className="text-xs font-medium mb-2 flex items-center gap-1">
                    <BadgeCheck className="w-4 h-4 text-brand" /> VLM extracted from <span className="font-semibold">{warrantyCardResult.fileName}</span>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                    {warrantyCardResult.customerName && (<><div className="text-muted-foreground">Customer</div><div className="font-medium">{warrantyCardResult.customerName}</div></>)}
                    {warrantyCardResult.productName && (<><div className="text-muted-foreground">Product</div><div className="font-medium">{warrantyCardResult.productName}</div></>)}
                    {warrantyCardResult.brand && (<><div className="text-muted-foreground">Brand</div><div className="font-medium">{warrantyCardResult.brand}</div></>)}
                    {warrantyCardResult.model && (<><div className="text-muted-foreground">Model</div><div className="font-medium">{warrantyCardResult.model}</div></>)}
                    {warrantyCardResult.serialNumber && (<><div className="text-muted-foreground">Serial Number</div><div className="font-medium">{warrantyCardResult.serialNumber}</div></>)}
                    {warrantyCardResult.purchaseDate && (<><div className="text-muted-foreground">Purchase Date</div><div className="font-medium">{warrantyCardResult.purchaseDate}</div></>)}
                    {warrantyCardResult.warrantyMonths != null && (<><div className="text-muted-foreground">Warranty Period</div><div className="font-medium">{warrantyCardResult.warrantyMonths} months</div></>)}
                    {warrantyCardResult.expiryDate && (<><div className="text-muted-foreground">Expiry Date</div><div className="font-medium">{warrantyCardResult.expiryDate}</div></>)}
                    {warrantyCardResult.linkedSaleId && (<><div className="text-muted-foreground">Linked Sale</div><div className="font-medium text-brand">{warrantyCardResult.linkedSaleId}</div></>)}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {warrantyResults === null ? (
            <EmptyState
              icon={Search}
              title="No lookup performed yet"
              desc="Enter a customer's phone number above to see all their purchases with warranty status. The AI chatbot does this automatically when customers ask about warranty."
            />
          ) : warrantyResults.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No purchases found"
              desc="This phone number has no recorded sales. The customer may have purchased elsewhere, or the number is mistyped."
            />
          ) : (
            <div className="space-y-3">
              <div className="text-sm text-muted-foreground">
                Found <span className="font-medium text-foreground">{warrantyResults.length}</span> purchase(s) for <span className="font-medium text-foreground">{warrantyPhone}</span>:
              </div>
              {warrantyResults.map((sale) => {
                const warrantyEnd = new Date(sale.warrantyEndDate)
                const isUnderWarranty = warrantyEnd >= new Date() && sale.status !== "returned"
                const daysLeft = Math.ceil((warrantyEnd.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
                return (
                  <Card key={sale.id} className={cn("hover:border-brand/40 transition-colors", !isUnderWarranty && "opacity-80")}>
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <span className="font-medium text-sm">{sale.productName}</span>
                            <Badge className={cn(SALE_STATUS_META[sale.status]?.color || "bg-gray-100", "text-[10px]")}>
                              {SALE_STATUS_META[sale.status]?.label || sale.status}
                            </Badge>
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[10px]",
                                isUnderWarranty ? "text-green-700 border-green-300" : "text-red-700 border-red-300"
                              )}
                            >
                              <Shield className="w-2.5 h-2.5 mr-0.5" />
                              {isUnderWarranty ? "Under Warranty" : "Out of Warranty"}
                            </Badge>
                          </div>
                          <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap mb-1">
                            <span className="flex items-center gap-1"><Receipt className="w-3 h-3" />{sale.invoiceNumber}</span>
                            {sale.serialNumber && <span className="flex items-center gap-1"><Cable className="w-3 h-3" />SN: {sale.serialNumber}</span>}
                            <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />Sold {new Date(sale.saleDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                          </div>
                          <div className="text-xs">
                            <span className="text-muted-foreground">Warranty period: </span>
                            <span className={cn("font-medium", isUnderWarranty ? "text-green-700" : "text-red-700")}>
                              {new Date(sale.warrantyStartDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                              {" → "}
                              {warrantyEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                            </span>
                            {isUnderWarranty ? (
                              <span className="text-green-700 ml-1">({daysLeft} day(s) left)</span>
                            ) : (
                              <span className="text-red-700 ml-1">(expired {Math.abs(daysLeft)} day(s) ago)</span>
                            )}
                          </div>
                          {sale.notes && (
                            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1.5">
                              <span className="font-medium">Note:</span> {sale.notes}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <ServiceRequestDialog
                            onSaved={loadAll}
                            sales={warrantyResults}
                            prefillSale={sale}
                            trigger={
                              <Button size="sm" variant="outline" className="h-7" title="Create service request for this sale">
                                <Wrench className="w-3.5 h-3.5 mr-1" /> Log Service
                              </Button>
                            }
                          />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Product Card ───────────────────────────────────────────────────────────
function ProductCard({ product, onSaved }: { product: any; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/electronics/products/${product.id}`)
      toast.success(`${product.name} removed from catalog`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const handleToggleAvailable = async () => {
    try {
      await api.patch(`/api/v1/electronics/products/${product.id}`, { isAvailable: !product.isAvailable })
      toast.success(`${product.name} ${!product.isAvailable ? "marked available" : "marked unavailable"}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const isLowStock = product.stockQuantity <= (product.reorderLevel || 5)
  const meta = CATEGORY_META[product.category] || CATEGORY_META["General"]
  const Icon = meta.icon

  // Parse specs JSON
  let specs: any = null
  if (product.specs) {
    try {
      specs = JSON.parse(product.specs as string)
    } catch { specs = null }
  }

  return (
    <Card className={cn("hover:border-brand/40 transition-colors", !product.isAvailable && "opacity-60")}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <Icon className="w-4 h-4 text-muted-foreground shrink-0" />
            <span className="font-medium text-sm truncate">{product.name}</span>
            {product.model && <Badge variant="outline" className="text-[9px]">{product.model}</Badge>}
          </div>
          <div className="text-right shrink-0">
            <div className="text-base font-bold flex items-center"><IndianRupee className="w-3 h-3" />{product.price.toLocaleString("en-IN")}</div>
          </div>
        </div>

        {product.brand && (
          <div className="text-xs text-muted-foreground mb-1">Brand: <span className="font-medium text-foreground">{product.brand}</span></div>
        )}
        {product.description && (
          <div className="text-[10px] text-muted-foreground mb-2 line-clamp-2">{product.description}</div>
        )}

        <div className="flex flex-wrap gap-1 mb-2">
          <Badge variant="secondary" className="text-[9px]">{product.category}</Badge>
          <Badge variant="outline" className="text-[9px] text-emerald-700 border-emerald-300">
            <Shield className="w-2.5 h-2.5 mr-0.5" />{product.warrantyMonths || 0} mo warranty
          </Badge>
          {!product.isAvailable && <Badge variant="outline" className="text-[9px] text-red-700 border-red-300">Unavailable</Badge>}
        </div>

        {/* Specs preview */}
        {specs && Object.keys(specs).length > 0 && (
          <div className="text-[10px] text-muted-foreground mb-2 grid grid-cols-2 gap-x-2 gap-y-0.5">
            {Object.entries(specs).slice(0, 4).map(([k, v]) => (
              <div key={k} className="truncate">
                <span className="text-muted-foreground/70">{k}:</span> <span className="text-foreground">{String(v)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Stock row */}
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground mb-2">
          <span className={cn("flex items-center gap-1", isLowStock ? "text-red-600 font-medium" : "")}>
            <Package className="w-3 h-3" />
            {product.stockQuantity} in stock
            {isLowStock && <AlertCircle className="w-3 h-3" />}
          </span>
          <span className="text-[10px]">Reorder ≤ {product.reorderLevel || 5}</span>
        </div>

        {/* Action bar */}
        <div className="flex items-center justify-between gap-1 pt-2 border-t">
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={handleToggleAvailable} title="Toggle availability">
              {product.isAvailable ? <CheckCircle2 className="w-3.5 h-3.5 text-green-600" /> : <XCircle className="w-3.5 h-3.5 text-red-600" />}
            </Button>
          </div>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setOpen(true)} title="Edit product">
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600" onClick={handleDelete} disabled={deleting} title="Delete product">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>

      <ProductDialog
        open={open}
        onOpenChange={setOpen}
        product={product}
        onSaved={() => { setOpen(false); onSaved() }}
      />
    </Card>
  )
}

// ─── Product Dialog (add / edit) ─────────────────────────────────────────────
function ProductDialog({
  open, onOpenChange, product, onSaved, trigger,
}: {
  open?: boolean
  onOpenChange?: (o: boolean) => void
  product?: any
  onSaved: () => void
  trigger?: React.ReactNode
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = open !== undefined
  const isOpen = isControlled ? open : internalOpen
  const setOpen = (v: boolean) => isControlled ? onOpenChange?.(v) : setInternalOpen(v)

  const [form, setForm] = useState({
    name: "", brand: "", model: "", category: "Mobile",
    description: "", price: 0, costPrice: 0, stockQuantity: 0,
    reorderLevel: 5, isAvailable: true, warrantyMonths: 12,
    specs: "", // free-form key: value lines, e.g. "screen: 6.5 inch\nram: 8GB"
  })
  const [saving, setSaving] = useState(false)

  const specsToString = (specs: any): string => {
    if (!specs) return ""
    if (typeof specs === "string") {
      try {
        const o = JSON.parse(specs)
        return Object.entries(o).map(([k, v]) => `${k}: ${v}`).join("\n")
      } catch {
        return specs
      }
    }
    return Object.entries(specs).map(([k, v]) => `${k}: ${v}`).join("\n")
  }

  const specsToJSON = (s: string): string => {
    if (!s.trim()) return ""
    const obj: Record<string, string> = {}
    s.split(/\n|,/).forEach((line) => {
      const idx = line.indexOf(":")
      if (idx > 0) {
        const k = line.slice(0, idx).trim()
        const v = line.slice(idx + 1).trim()
        if (k) obj[k] = v
      }
    })
    return Object.keys(obj).length > 0 ? JSON.stringify(obj) : ""
  }

  useEffect(() => {
    if (product) {
      setForm({
        name: product.name || "",
        brand: product.brand || "",
        model: product.model || "",
        category: product.category || "Mobile",
        description: product.description || "",
        price: product.price || 0,
        costPrice: product.costPrice || 0,
        stockQuantity: product.stockQuantity ?? 0,
        reorderLevel: product.reorderLevel ?? 5,
        isAvailable: product.isAvailable ?? true,
        warrantyMonths: product.warrantyMonths ?? 12,
        specs: specsToString(product.specs),
      })
    } else {
      setForm({
        name: "", brand: "", model: "", category: "Mobile",
        description: "", price: 0, costPrice: 0, stockQuantity: 0,
        reorderLevel: 5, isAvailable: true, warrantyMonths: 12,
        specs: "",
      })
    }
  }, [product, isOpen])

  const handleSave = async () => {
    if (!form.name || !form.brand || !form.price) {
      toast.error("Name, brand and price are required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        ...form,
        costPrice: form.costPrice || undefined,
        specs: specsToJSON(form.specs) || undefined,
      }
      if (product) {
        await api.patch(`/api/v1/electronics/products/${product.id}`, payload)
        toast.success(`${form.name} updated!`)
      } else {
        await api.post("/api/v1/electronics/products", payload)
        toast.success(`${form.name} added to catalog!`)
      }
      setOpen(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{product ? "Edit Product" : "Add Product to Catalog"}</DialogTitle>
          <DialogDescription>
            {product ? "Update product details, stock, or warranty period." : "Add products like Samsung 55\" 4K TV, Sony WH-1000XM5, Dell XPS 13. Warranty months auto-calculate warranty end date on every sale."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Product Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder='Samsung 55" Crystal 4K UHD TV' />
          </div>
          <div className="space-y-1.5">
            <Label>Brand *</Label>
            <Input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="Samsung" />
          </div>
          <div className="space-y-1.5">
            <Label>Model Number</Label>
            <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="UA55CU8000RXTXT" />
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PRODUCT_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Price (₹) *</Label>
            <Input type="number" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })} placeholder="64999" />
          </div>
          <div className="space-y-1.5">
            <Label>Cost Price (₹)</Label>
            <Input type="number" step="0.01" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: parseFloat(e.target.value) || 0 })} placeholder="52000" />
          </div>
          <div className="space-y-1.5">
            <Label>Stock Quantity</Label>
            <Input type="number" value={form.stockQuantity} onChange={(e) => setForm({ ...form, stockQuantity: parseInt(e.target.value) || 0 })} placeholder="12" />
          </div>
          <div className="space-y-1.5">
            <Label>Reorder Level</Label>
            <Input type="number" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: parseInt(e.target.value) || 5 })} placeholder="5" />
          </div>
          <div className="space-y-1.5">
            <Label>Warranty Months</Label>
            <Input type="number" min={0} max={120} value={form.warrantyMonths} onChange={(e) => setForm({ ...form, warrantyMonths: parseInt(e.target.value) || 0 })} placeholder="12" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="55-inch Crystal 4K UHD Smart TV with Quantum HDR, PurColor, Tizen OS." />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Specifications (key: value per line)</Label>
            <Textarea value={form.specs} onChange={(e) => setForm({ ...form, specs: e.target.value })} rows={3} placeholder={"screen: 55 inch 4K UHD\nrefresh_rate: 60 Hz\nhdr: Quantum HDR\nos: Tizen\nports: 3 HDMI, 2 USB"} />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Switch checked={form.isAvailable} onCheckedChange={(v) => setForm({ ...form, isAvailable: v })} />
            <Label className="flex items-center gap-1 cursor-pointer">
              <CheckCircle2 className="w-3 h-3 text-green-600" /> Available for sale
            </Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : product ? "Update Product" : "Add to Catalog"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Sale Card ──────────────────────────────────────────────────────────────
function SaleCard({ sale, onSaved }: { sale: any; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [updating, setUpdating] = useState(false)

  const warrantyEnd = new Date(sale.warrantyEndDate)
  const warrantyStart = new Date(sale.warrantyStartDate)
  const now = new Date()
  const isUnderWarranty = warrantyEnd >= now && sale.status !== "returned"
  const daysLeft = Math.ceil((warrantyEnd.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
  const isExpiringSoon = isUnderWarranty && daysLeft <= 30

  const saleDate = new Date(sale.saleDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/electronics/sales/${sale.id}`)
      toast.success(`Sale ${sale.invoiceNumber} deleted`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const cycleStatus = async () => {
    setUpdating(true)
    try {
      const next = sale.status === "sold" ? "returned" : sale.status === "returned" ? "exchanged" : "sold"
      await api.patch(`/api/v1/electronics/sales/${sale.id}`, { status: next })
      toast.success(`Marked as ${next}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUpdating(false)
    }
  }

  return (
    <Card className={cn("hover:border-brand/40 transition-colors", !isUnderWarranty && "opacity-80", isExpiringSoon && "border-amber-300")}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className={cn(
              "flex items-center justify-center w-10 h-10 rounded-full shrink-0",
              sale.status === "sold" ? "bg-green-100 text-green-700" :
              sale.status === "returned" ? "bg-red-100 text-red-700" :
              "bg-blue-100 text-blue-700"
            )}>
              <Receipt className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-sm">{sale.productName}</span>
                <Badge className={cn(SALE_STATUS_META[sale.status]?.color || "bg-gray-100", "text-[10px]")}>
                  {SALE_STATUS_META[sale.status]?.label || sale.status}
                </Badge>
                <Badge
                  variant="outline"
                  className={cn(
                    "text-[10px]",
                    isUnderWarranty ? "text-green-700 border-green-300" : "text-red-700 border-red-300"
                  )}
                >
                  <Shield className="w-2.5 h-2.5 mr-0.5" />
                  {isUnderWarranty ? "Under Warranty" : "Out of Warranty"}
                </Badge>
                {isExpiringSoon && (
                  <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300">
                    <AlertCircle className="w-2.5 h-2.5 mr-0.5" />Expiring soon
                  </Badge>
                )}
              </div>
              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                <span className="flex items-center gap-1"><User className="w-3 h-3" />{sale.customerName}</span>
                <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{sale.customerPhone}</span>
                <span className="flex items-center gap-1"><Receipt className="w-3 h-3" />Inv: {sale.invoiceNumber}</span>
                {sale.serialNumber && <span className="flex items-center gap-1"><Cable className="w-3 h-3" />SN: {sale.serialNumber}</span>}
                <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{saleDate}</span>
                <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" />{sale.salePrice.toLocaleString("en-IN")}</span>
              </div>
              <div className="text-xs mt-0.5">
                <span className="text-muted-foreground">Warranty: </span>
                <span className={cn("font-medium", isUnderWarranty ? "text-green-700" : "text-red-700")}>
                  {warrantyStart.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  {" → "}
                  {warrantyEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                </span>
                {isUnderWarranty ? (
                  <span className="text-green-700 ml-1">({daysLeft} day(s) left)</span>
                ) : (
                  <span className="text-red-700 ml-1">(expired {Math.abs(daysLeft)} day(s) ago)</span>
                )}
              </div>
              {sale.notes && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1.5">
                  <span className="font-medium">Note:</span> {sale.notes}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button size="sm" variant="outline" className="h-7" disabled={updating} onClick={cycleStatus} title="Cycle status (sold → returned → exchanged → sold)">
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> {SALE_STATUS_META[sale.status]?.label || sale.status}
            </Button>
            <ServiceRequestDialog
              onSaved={onSaved}
              sales={[sale]}
              prefillSale={sale}
              trigger={
                <Button size="sm" variant="outline" className="h-7" title="Log a service request for this sale">
                  <Wrench className="w-3.5 h-3.5" />
                </Button>
              }
            />
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setOpen(true)} title="View sale detail">
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600" disabled={deleting} onClick={handleDelete} title="Delete sale">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>

      <SaleDetailDialog
        open={open}
        onOpenChange={setOpen}
        sale={sale}
        onSaved={() => { setOpen(false); onSaved() }}
      />
    </Card>
  )
}

// ─── Sale Detail Dialog (read-only + status update) ──────────────────────────
function SaleDetailDialog({
  open, onOpenChange, sale, onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  sale: any
  onSaved: () => void
}) {
  const [status, setStatus] = useState<string>(sale?.status || "sold")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (sale) setStatus(sale.status)
  }, [sale])

  if (!sale) return null

  const warrantyEnd = new Date(sale.warrantyEndDate)
  const isUnderWarranty = warrantyEnd >= new Date() && sale.status !== "returned"

  const handleUpdateStatus = async () => {
    setSaving(true)
    try {
      await api.patch(`/api/v1/electronics/sales/${sale.id}`, { status })
      toast.success("Sale status updated")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onOpenChange(false)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="w-5 h-5" /> {sale.invoiceNumber}
          </DialogTitle>
          <DialogDescription>Sale detail and warranty information.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <InfoCard label="Customer" value={sale.customerName} icon={User} />
            <InfoCard label="Phone" value={sale.customerPhone} icon={Phone} />
            <InfoCard label="Invoice Number" value={sale.invoiceNumber} icon={Receipt} />
            {sale.serialNumber && <InfoCard label="Serial Number" value={sale.serialNumber} icon={Cable} />}
            <InfoCard label="Sale Price" value={`₹${sale.salePrice.toLocaleString("en-IN")}`} icon={IndianRupee} />
            <InfoCard label="Sale Date" value={new Date(sale.saleDate).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })} icon={Calendar} />
            <InfoCard label="Warranty Start" value={new Date(sale.warrantyStartDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} icon={Shield} />
            <InfoCard label="Warranty End" value={new Date(sale.warrantyEndDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} icon={Shield} />
          </div>

          {/* Warranty status box */}
          <div className={cn(
            "p-3 rounded-lg border",
            isUnderWarranty ? "bg-green-50 border-green-200" : "bg-red-50 border-red-200"
          )}>
            <div className="text-xs font-medium flex items-center gap-1.5">
              <Shield className={cn("w-3.5 h-3.5", isUnderWarranty ? "text-green-700" : "text-red-700")} />
              {isUnderWarranty ? "Product is under warranty" : "Warranty expired"}
            </div>
            <div className="text-xs mt-1 text-muted-foreground">
              {isUnderWarranty
                ? "Customer is eligible for free repair / replacement under warranty terms."
                : "Customer must be quoted for paid service. Suggest AMC extension if applicable."}
            </div>
          </div>

          {sale.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Sale Notes</div>
              <div className="text-sm text-amber-800">{sale.notes}</div>
            </div>
          )}

          <div className="space-y-2">
            <Label>Update Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="sold">Sold</SelectItem>
                <SelectItem value="returned">Returned</SelectItem>
                <SelectItem value="exchanged">Exchanged</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={handleUpdateStatus} disabled={saving} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
              {saving ? "Updating…" : "Update Status"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Sale Dialog (create new sale) ───────────────────────────────────────────
function SaleDialog({
  onSaved, trigger, products,
}: {
  onSaved: () => void
  trigger: React.ReactNode
  products: any[]
}) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    productId: "",
    customerName: "", customerPhone: "", customerEmail: "",
    invoiceNumber: "", serialNumber: "",
    salePrice: 0, saleDate: "", warrantyStartDate: "",
    notes: "",
  })
  const [saving, setSaving] = useState(false)

  const todayStr = (() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  })()

  useEffect(() => {
    if (open) {
      setForm({
        productId: "", customerName: "", customerPhone: "", customerEmail: "",
        invoiceNumber: "", serialNumber: "",
        salePrice: 0, saleDate: todayStr, warrantyStartDate: todayStr,
        notes: "",
      })
    }
  }, [open])

  // When product is selected, auto-fill salePrice from product.price
  const selectedProduct = products.find((p) => p.id === form.productId)
  const computedWarrantyEnd = (() => {
    if (!selectedProduct) return null
    const start = form.warrantyStartDate ? new Date(form.warrantyStartDate) : new Date()
    if (isNaN(start.getTime())) return null
    const end = new Date(start)
    end.setMonth(end.getMonth() + (selectedProduct.warrantyMonths || 0))
    return end
  })()

  const handleProductSelect = (id: string) => {
    const p = products.find((pp) => pp.id === id)
    setForm({ ...form, productId: id, salePrice: p?.price || 0 })
  }

  const handleSave = async () => {
    if (!form.productId || !form.customerName || !form.customerPhone || !form.invoiceNumber || !form.salePrice) {
      toast.error("Product, customer name, phone, invoice #, and sale price are required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        ...form,
        customerEmail: form.customerEmail || undefined,
        serialNumber: form.serialNumber || undefined,
        notes: form.notes || undefined,
      }
      await api.post("/api/v1/electronics/sales", payload)
      toast.success("Sale recorded — warranty registered!")
      setOpen(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record New Sale</DialogTitle>
          <DialogDescription>Select the product sold and enter customer details. The warranty end date is auto-calculated from the product&apos;s warranty months.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Product *</Label>
            <Select value={form.productId} onValueChange={handleProductSelect}>
              <SelectTrigger><SelectValue placeholder="Select product sold" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {products.length === 0 ? (
                  <SelectItem value="_none" disabled>No products in catalog. Add products first.</SelectItem>
                ) : products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.brand} — {p.name} {p.model ? `(${p.model})` : ""} · ₹{p.price.toLocaleString("en-IN")} · {p.warrantyMonths}mo
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedProduct && (
            <div className="sm:col-span-2 p-2 rounded-lg bg-secondary/50 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="secondary" className="text-[9px]">{selectedProduct.category}</Badge>
                <span className="text-muted-foreground">Warranty: <span className="font-medium text-foreground">{selectedProduct.warrantyMonths || 0} months</span></span>
                <span className="text-muted-foreground">· Price: <span className="font-medium text-foreground">₹{selectedProduct.price.toLocaleString("en-IN")}</span></span>
                <span className="text-muted-foreground">· Stock: <span className="font-medium text-foreground">{selectedProduct.stockQuantity}</span></span>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Customer Name *</Label>
            <Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Rahul Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Customer Phone *</Label>
            <Input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Customer Email</Label>
            <Input type="email" value={form.customerEmail} onChange={(e) => setForm({ ...form, customerEmail: e.target.value })} placeholder="rahul@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Invoice Number *</Label>
            <Input value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} placeholder="INV-2025-0042" />
          </div>
          <div className="space-y-1.5">
            <Label>Serial Number (IMEI / Unit SN)</Label>
            <Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="SN: 0XK22ABC123 / IMEI: 356911090612345" />
          </div>
          <div className="space-y-1.5">
            <Label>Sale Price (₹) *</Label>
            <Input type="number" step="0.01" value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: parseFloat(e.target.value) || 0 })} placeholder="64999" />
          </div>
          <div className="space-y-1.5">
            <Label>Sale Date</Label>
            <Input type="date" value={form.saleDate} onChange={(e) => setForm({ ...form, saleDate: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>Warranty Start Date</Label>
            <Input type="date" value={form.warrantyStartDate} onChange={(e) => setForm({ ...form, warrantyStartDate: e.target.value })} />
          </div>
          {computedWarrantyEnd && (
            <div className="sm:col-span-2 p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" />
              <span className="font-medium">Auto-calculated warranty end:</span>
              <span>{computedWarrantyEnd.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</span>
            </div>
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Free home delivery, demo scheduled for Saturday." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Record Sale"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Service Request Card ────────────────────────────────────────────────────
function ServiceRequestCard({ request, onSaved }: { request: any; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [updating, setUpdating] = useState(false)

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/electronics/service-requests/${request.id}`)
      toast.success("Service request deleted")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const advanceStatus = async () => {
    setUpdating(true)
    try {
      const order = ["pending", "diagnosed", "in_progress", "completed"]
      const idx = order.indexOf(request.status)
      const next = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : request.status
      await api.patch(`/api/v1/electronics/service-requests/${request.id}`, { status: next })
      toast.success(`Marked as ${next.replace("_", " ")}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUpdating(false)
    }
  }

  const createdAt = new Date(request.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
  const serviceMeta = SERVICE_TYPES[request.serviceType] || SERVICE_TYPES["general"]
  const ServiceIcon = serviceMeta.icon
  const priorityMeta = PRIORITY_META[request.priority] || PRIORITY_META["normal"]
  const statusMeta = SERVICE_STATUS_META[request.status] || SERVICE_STATUS_META["pending"]
  const isCompleted = request.status === "completed"
  const isRejected = request.status === "rejected"

  // Warranty check via linked sale
  const saleWarrantyEnd = request.sale?.warrantyEndDate ? new Date(request.sale.warrantyEndDate) : null
  const isUnderSaleWarranty = saleWarrantyEnd && saleWarrantyEnd >= new Date()

  return (
    <Card className={cn(
      "hover:border-brand/40 transition-colors",
      request.priority === "urgent" && "border-red-300",
      isCompleted && "opacity-70",
      isRejected && "opacity-60"
    )}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className={cn(
              "flex items-center justify-center w-10 h-10 rounded-full shrink-0",
              isCompleted ? "bg-green-100 text-green-700" :
              isRejected ? "bg-red-100 text-red-700" :
              request.status === "escalated" ? "bg-orange-100 text-orange-700" :
              request.status === "in_progress" ? "bg-indigo-100 text-indigo-700" :
              request.status === "diagnosed" ? "bg-blue-100 text-blue-700" :
              "bg-amber-100 text-amber-700"
            )}>
              <ServiceIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-sm">{request.productBrand} {request.productModel}</span>
                <Badge className={cn(statusMeta.color, "text-[10px]")}>{statusMeta.label}</Badge>
                <Badge className={cn(priorityMeta.color, "text-[10px]")}>{priorityMeta.label} priority</Badge>
                {request.warrantyClaim && (
                  <Badge variant="outline" className="text-[10px] text-emerald-700 border-emerald-300">
                    <Shield className="w-2.5 h-2.5 mr-0.5" />Warranty claim
                  </Badge>
                )}
                {request.assignedTech && (
                  <Badge variant="outline" className="text-[10px]"><User className="w-2.5 h-2.5 mr-0.5" />Tech: {request.assignedTech}</Badge>
                )}
              </div>
              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                <span className="flex items-center gap-1"><User className="w-3 h-3" />{request.customerName}</span>
                <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{request.customerPhone}</span>
                {request.serialNumber && <span className="flex items-center gap-1"><Cable className="w-3 h-3" />SN: {request.serialNumber}</span>}
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{createdAt}</span>
              </div>
              <div className="text-xs text-foreground mt-1">
                <span className="text-muted-foreground">Issue:</span> {request.issueDescription}
              </div>
              {/* Service pipeline */}
              <div className="flex items-center gap-1 mt-2">
                {SERVICE_PIPELINE.map((step, i) => {
                  const active = request.status === step
                  const passed = SERVICE_PIPELINE.indexOf(request.status) > i
                  return (
                    <div key={step} className="flex items-center gap-1 flex-1">
                      <div className={cn(
                        "flex items-center justify-center px-1.5 py-0.5 rounded text-[9px] flex-1",
                        active ? SERVICE_STATUS_META[step].color :
                        passed ? "bg-green-100 text-green-700" :
                        "bg-background text-muted-foreground border"
                      )}>
                        {SERVICE_STATUS_META[step].label}
                      </div>
                      {i < SERVICE_PIPELINE.length - 1 && <ChevronRight className="w-2.5 h-2.5 text-muted-foreground" />}
                    </div>
                  )
                })}
                {(request.status === "rejected" || request.status === "escalated") && (
                  <Badge className={cn(statusMeta.color, "text-[9px] ml-1")}>{statusMeta.label}</Badge>
                )}
              </div>
              {/* Linked sale / warranty info */}
              {request.sale && (
                <div className="text-[10px] text-muted-foreground mt-1.5 flex items-center gap-1.5">
                  <Receipt className="w-2.5 h-2.5" />
                  Linked: {request.sale.invoiceNumber} · {request.sale.productName}
                  {saleWarrantyEnd && (
                    <Badge variant="outline" className={cn("text-[9px] ml-1", isUnderSaleWarranty ? "text-emerald-700 border-emerald-300" : "text-red-700 border-red-300")}>
                      <Shield className="w-2.5 h-2.5 mr-0.5" />
                      {isUnderSaleWarranty ? "Under warranty" : "Out of warranty"}
                    </Badge>
                  )}
                </div>
              )}
              {/* Costs */}
              {(request.estimatedCost || request.actualCost) && (
                <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-3">
                  {request.estimatedCost != null && (
                    <span>Est: <span className="font-medium text-foreground">₹{request.estimatedCost.toLocaleString("en-IN")}</span></span>
                  )}
                  {request.actualCost != null && (
                    <span>Actual: <span className="font-medium text-foreground">₹{request.actualCost.toLocaleString("en-IN")}</span></span>
                  )}
                </div>
              )}
              {request.notes && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1.5">
                  <span className="font-medium">Note:</span> {request.notes}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!isCompleted && !isRejected && (
              <Button size="sm" variant="outline" className="h-7" disabled={updating} onClick={advanceStatus} title="Advance to next status">
                <ChevronRight className="w-3.5 h-3.5 mr-1" /> Advance
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setOpen(true)} title="Edit service request">
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600" disabled={deleting} onClick={handleDelete} title="Delete service request">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>

      <ServiceRequestDetailDialog
        open={open}
        onOpenChange={setOpen}
        request={request}
        onSaved={() => { setOpen(false); onSaved() }}
      />
    </Card>
  )
}

// ─── Service Request Detail Dialog (edit + advance) ──────────────────────────
function ServiceRequestDetailDialog({
  open, onOpenChange, request, onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  request: any
  onSaved: () => void
}) {
  const [form, setForm] = useState<any>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (request) {
      setForm({
        status: request.status,
        priority: request.priority,
        assignedTech: request.assignedTech || "",
        estimatedCost: request.estimatedCost ?? 0,
        actualCost: request.actualCost ?? 0,
        warrantyClaim: request.warrantyClaim,
        notes: request.notes || "",
      })
    }
  }, [request])

  if (!request || !form) return null

  const handleSave = async () => {
    setSaving(true)
    try {
      const payload: any = {
        status: form.status,
        priority: form.priority,
        assignedTech: form.assignedTech || null,
        estimatedCost: form.estimatedCost || null,
        actualCost: form.actualCost || null,
        warrantyClaim: form.warrantyClaim,
        notes: form.notes || null,
      }
      await api.patch(`/api/v1/electronics/service-requests/${request.id}`, payload)
      toast.success("Service request updated")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onOpenChange(false)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wrench className="w-5 h-5" /> Service Request — {request.productBrand} {request.productModel}
          </DialogTitle>
          <DialogDescription>Update status, assign technician, and record costs.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <InfoCard label="Customer" value={request.customerName} icon={User} />
            <InfoCard label="Phone" value={request.customerPhone} icon={Phone} />
            <InfoCard label="Product" value={`${request.productBrand} ${request.productModel}`} icon={Package} />
            {request.serialNumber && <InfoCard label="Serial #" value={request.serialNumber} icon={Cable} />}
            {request.scheduledDate && <InfoCard label="Scheduled" value={new Date(request.scheduledDate).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} icon={Calendar} />}
            {request.completedDate && <InfoCard label="Completed" value={new Date(request.completedDate).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} icon={CheckCircle2} />}
          </div>

          <div className="p-3 rounded-lg bg-secondary/50 text-sm">
            <div className="text-xs text-muted-foreground mb-1">Issue Description</div>
            <div>{request.issueDescription}</div>
          </div>

          {/* Editable fields */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(SERVICE_STATUS_META).map(([val, meta]) => (
                    <SelectItem key={val} value={val}>{meta.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PRIORITY_META).map(([val, meta]) => (
                    <SelectItem key={val} value={val}>{meta.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Assigned Technician</Label>
              <Input value={form.assignedTech} onChange={(e) => setForm({ ...form, assignedTech: e.target.value })} placeholder="Ravi Kumar" />
            </div>
            <div className="space-y-1.5">
              <Label>Estimated Cost (₹)</Label>
              <Input type="number" step="0.01" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: parseFloat(e.target.value) || 0 })} placeholder="1500" />
            </div>
            <div className="space-y-1.5">
              <Label>Actual Cost (₹)</Label>
              <Input type="number" step="0.01" value={form.actualCost} onChange={(e) => setForm({ ...form, actualCost: parseFloat(e.target.value) || 0 })} placeholder="1325" />
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={form.warrantyClaim} onCheckedChange={(v) => setForm({ ...form, warrantyClaim: v })} />
              <Label className="flex items-center gap-1 cursor-pointer">
                <Shield className="w-3 h-3 text-emerald-700" /> Warranty claim
              </Label>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Customer requested pickup. Estimate shared via WhatsApp." />
          </div>

          <Button onClick={handleSave} disabled={saving} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Updating…" : "Update Service Request"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Service Request Dialog (create) ─────────────────────────────────────────
function ServiceRequestDialog({
  onSaved, trigger, sales, prefillSale,
}: {
  onSaved: () => void
  trigger: React.ReactNode
  sales: any[]
  prefillSale?: any
}) {
  const [open, setOpen] = useState(false)
  const [linkToSale, setLinkToSale] = useState<string>(prefillSale?.id ? prefillSale.id : "")
  const [form, setForm] = useState({
    customerName: "", customerPhone: "",
    productBrand: "", productModel: "", serialNumber: "",
    issueDescription: "", serviceType: "repair",
    priority: "normal", assignedTech: "",
    estimatedCost: 0, warrantyClaim: false,
    scheduledDate: "", notes: "",
  })
  const [saving, setSaving] = useState(false)

  const defaultScheduled = (() => {
    const d = new Date()
    d.setDate(d.getDate() + 2)
    d.setHours(11, 0, 0, 0)
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  })()

  useEffect(() => {
    if (open) {
      if (prefillSale) {
        // Auto-fill from the prefilled sale
        setLinkToSale(prefillSale.id)
        setForm({
          customerName: prefillSale.customerName || "",
          customerPhone: prefillSale.customerPhone || "",
          productBrand: prefillSale.product?.brand || prefillSale.productBrand || "",
          productModel: prefillSale.product?.model || prefillSale.productModel || "",
          serialNumber: prefillSale.serialNumber || "",
          issueDescription: "",
          serviceType: prefillSale.warrantyEndDate && new Date(prefillSale.warrantyEndDate) >= new Date() ? "warranty_claim" : "repair",
          priority: "normal",
          assignedTech: "",
          estimatedCost: 0,
          warrantyClaim: !!(prefillSale.warrantyEndDate && new Date(prefillSale.warrantyEndDate) >= new Date()),
          scheduledDate: defaultScheduled,
          notes: "",
        })
      } else {
        setLinkToSale("")
        setForm({
          customerName: "", customerPhone: "",
          productBrand: "", productModel: "", serialNumber: "",
          issueDescription: "", serviceType: "repair",
          priority: "normal", assignedTech: "",
          estimatedCost: 0, warrantyClaim: false,
          scheduledDate: defaultScheduled, notes: "",
        })
      }
    }
  }, [open, prefillSale])

  // When linked sale is selected, auto-fill customer info + product info + serial
  const handleSaleLink = (saleId: string) => {
    setLinkToSale(saleId)
    if (!saleId) return
    const sale = sales.find((s) => s.id === saleId)
    if (sale) {
      setForm({
        ...form,
        customerName: sale.customerName || form.customerName,
        customerPhone: sale.customerPhone || form.customerPhone,
        productBrand: sale.product?.brand || form.productBrand,
        productModel: sale.product?.model || sale.productName || form.productModel,
        serialNumber: sale.serialNumber || form.serialNumber,
        serviceType: sale.warrantyEndDate && new Date(sale.warrantyEndDate) >= new Date() ? "warranty_claim" : form.serviceType,
        warrantyClaim: !!(sale.warrantyEndDate && new Date(sale.warrantyEndDate) >= new Date()),
      })
    }
  }

  const handleSave = async () => {
    if (!form.customerName || !form.customerPhone || !form.productBrand || !form.productModel || !form.issueDescription) {
      toast.error("Customer info, product brand/model and issue description are required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        ...form,
        saleId: linkToSale || undefined,
        estimatedCost: form.estimatedCost || undefined,
        scheduledDate: form.scheduledDate || undefined,
        notes: form.notes || undefined,
        assignedTech: form.assignedTech || undefined,
      }
      await api.post("/api/v1/electronics/service-requests", payload)
      toast.success("Service request logged!")
      setOpen(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Service Request</DialogTitle>
          <DialogDescription>
            Log a service request from a customer. If the product was purchased from you, link the sale to auto-fill customer info and warranty status.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label>Link to existing sale (optional)</Label>
            <Select value={linkToSale} onValueChange={handleSaleLink}>
              <SelectTrigger><SelectValue placeholder="Select a sale or skip" /></SelectTrigger>
              <SelectContent className="max-h-60">
                <SelectItem value="">Not linked — walk-in / external product</SelectItem>
                {sales.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.invoiceNumber} · {s.customerName} · {s.productName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Customer Name *</Label>
              <Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Rahul Sharma" />
            </div>
            <div className="space-y-1.5">
              <Label>Customer Phone *</Label>
              <Input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="+91 9876543210" />
            </div>
            <div className="space-y-1.5">
              <Label>Product Brand *</Label>
              <Input value={form.productBrand} onChange={(e) => setForm({ ...form, productBrand: e.target.value })} placeholder="Samsung" />
            </div>
            <div className="space-y-1.5">
              <Label>Product Model *</Label>
              <Input value={form.productModel} onChange={(e) => setForm({ ...form, productModel: e.target.value })} placeholder="UA55CU8000RXTXT" />
            </div>
            <div className="space-y-1.5">
              <Label>Serial Number (IMEI / Unit SN)</Label>
              <Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} placeholder="SN: 0XK22ABC123" />
            </div>
            <div className="space-y-1.5">
              <Label>Service Type</Label>
              <Select value={form.serviceType} onValueChange={(v) => setForm({ ...form, serviceType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(SERVICE_TYPES).map(([val, meta]) => (
                    <SelectItem key={val} value={val}>{meta.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PRIORITY_META).map(([val, meta]) => (
                    <SelectItem key={val} value={val}>{meta.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Assigned Technician</Label>
              <Input value={form.assignedTech} onChange={(e) => setForm({ ...form, assignedTech: e.target.value })} placeholder="Ravi Kumar" />
            </div>
            <div className="space-y-1.5">
              <Label>Estimated Cost (₹)</Label>
              <Input type="number" step="0.01" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: parseFloat(e.target.value) || 0 })} placeholder="1500" />
            </div>
            <div className="space-y-1.5">
              <Label>Scheduled Date</Label>
              <Input type="datetime-local" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
            </div>
            <div className="flex items-center gap-2 sm:col-span-2">
              <Switch checked={form.warrantyClaim} onCheckedChange={(v) => setForm({ ...form, warrantyClaim: v, serviceType: v ? "warranty_claim" : form.serviceType })} />
              <Label className="flex items-center gap-1 cursor-pointer">
                <Shield className="w-3 h-3 text-emerald-700" /> Customer is filing a warranty claim (no charge if under warranty)
              </Label>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Issue Description *</Label>
              <Textarea value={form.issueDescription} onChange={(e) => setForm({ ...form, issueDescription: e.target.value })} rows={3} placeholder="TV screen flickers after 20 mins of use. No physical damage. Customer reports issue started 2 days ago." />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Notes</Label>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Customer requested pickup. Estimate shared via WhatsApp." />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Log Service Request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function InfoCard({ label, value, icon: Icon }: { label: string; value: string; icon: any }) {
  return (
    <div className="p-2 rounded-lg bg-secondary/50">
      <div className="text-[10px] text-muted-foreground flex items-center gap-1"><Icon className="w-3 h-3" /> {label}</div>
      <div className="text-sm font-medium mt-0.5">{value}</div>
    </div>
  )
}

function EmptyState({ icon: Icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <div className="text-center py-12">
      <Icon className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
      <div className="font-medium text-sm mb-1">{title}</div>
      <div className="text-sm text-muted-foreground max-w-md mx-auto">{desc}</div>
    </div>
  )
}
