"use client"

import { useEffect, useState, useCallback } from "react"
import {
  Building2, LayoutDashboard, Package, Tag, Warehouse, Receipt,
  Scale, Landmark, ShieldAlert, FileBarChart, GitBranch, Store,
  Boxes, Wrench, Factory, ClipboardList, Clock, FolderKanban,
  Truck, Users, Brain, Scan, MessageSquare, TrendingUp,
  Plus, Trash2, Pencil, IndianRupee, CheckCircle2, XCircle,
  AlertCircle, Loader2, Upload, Download,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ──────────────────────────────────────────────────────────────────

interface MsmeTabProps {
  me: MeResponse
  onRefresh: () => void
}

interface Category {
  id: string
  name: string
  slug: string
  level: number
  children: Category[]
  productCount: number
  serviceCount: number
}

interface Product {
  id: string
  name: string
  slug: string
  salePrice: number
  mrp?: number
  brand?: string
  hsnCode?: string
  gstRate?: number
  unitOfMeasure: string
  isActive: boolean
  category?: { id: string; name: string; slug: string }
  _count?: { variants: number; images: number; priceLists: number }
}

interface Service {
  id: string
  name: string
  slug: string
  pricingModel: string
  defaultPrice: number
  sacCode?: string
  gstRate?: number
  isBookable: boolean
  isActive: boolean
  category?: { id: string; name: string; slug: string }
}

interface Branch {
  id: string
  branchCode: string
  name: string
  branchType: string
  state?: string
  gstin?: string
  contactPerson?: string
  contactPhone?: string
  isActive: boolean
}

interface PriceList {
  id: string
  name: string
  customerSegment: string
  discountType: string
  discountValue: number
  computedPrice: number
  minOrderQty: number
  effectiveFrom: string
  effectiveUntil?: string
  isActive: boolean
  product?: { id: string; name: string; salePrice: number }
  service?: { id: string; name: string; defaultPrice: number }
}

interface TdsChallan {
  id: string
  challanNumber: string
  challanDate: string
  sectionCode: string
  sectionName: string
  totalAmount: number
  tdsAmount: number
  status: string
}

interface SamadhaanFiling {
  id: string
  filingType: string
  delayDays: number
  invoiceAmount: number
  interestAmount?: number
  totalClaim?: number
  status: string
  notes?: string
}

interface OwnerDashboard {
  todaySales: number
  todayCollections: number
  todayExpenses: number
  debtorAgingSummary: { "0-30": number; "31-60": number; "61-90": number; "90+": number }
  top5SkusSoldToday: Array<{ productId: string; name: string; qty: number; revenue: number }>
  lowStockAlerts: Array<{ productId: string; name: string; currentStock: number; reorderLevel: number }>
  festivalsInNext30Days: Array<{ name: string; daysLeft: number; recommendedStockupProducts: string[] }>
}

// ─── Constants ──────────────────────────────────────────────────────────────

const ACTIVITY_TYPES = [
  { value: "manufacturing", label: "Manufacturing", icon: Factory },
  { value: "trading", label: "Trading", icon: Store },
  { value: "services", label: "Services", icon: Briefcase },
] as const

const BRANCH_TYPES = [
  { value: "factory", label: "Factory" },
  { value: "sales_office", label: "Sales Office" },
  { value: "godown", label: "Godown" },
  { value: "warehouse", label: "Warehouse" },
  { value: "head_office", label: "Head Office" },
] as const

const PRICING_MODELS = [
  { value: "fixed", label: "Fixed Price" },
  { value: "hourly", label: "Hourly Rate" },
  { value: "per_day", label: "Per Day" },
  { value: "per_session", label: "Per Session" },
  { value: "per_project", label: "Per Project" },
  { value: "retainer_monthly", label: "Monthly Retainer" },
] as const

const DISCOUNT_TYPES = [
  { value: "percentage", label: "Percentage (%)" },
  { value: "flat_amount", label: "Flat Amount (₹)" },
  { value: "override_price", label: "Override Price (₹)" },
] as const

const CUSTOMER_SEGMENTS = [
  { value: "retail", label: "Retail" },
  { value: "wholesale", label: "Wholesale" },
  { value: "distributor", label: "Distributor" },
  { value: "b2b_reseller", label: "B2B Reseller" },
  { value: "govt_institution", label: "Govt Institution" },
  { value: "walker_in", label: "Walk-in" },
  { value: "festival", label: "Festival Special" },
] as const

const TDS_SECTIONS: Record<string, { ratePct: number; sectionName: string }> = {
  "192": { ratePct: 0, sectionName: "Salary (slab)" },
  "194A": { ratePct: 10, sectionName: "Interest" },
  "194C": { ratePct: 1, sectionName: "Contract" },
  "194H": { ratePct: 5, sectionName: "Commission" },
  "194I": { ratePct: 10, sectionName: "Rent" },
  "194J": { ratePct: 10, sectionName: "Professional fees" },
  "194K": { ratePct: 10, sectionName: "Mutual fund" },
  "194Q": { ratePct: 0.1, sectionName: "Purchase > ₹50L" },
  "194R": { ratePct: 10, sectionName: "Benefit / perquisite" },
}

// ─── Helper: format currency ─────────────────────────────────────────────────

function fmtINR(n: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n || 0)
}

function fmtDate(d: string | Date): string {
  return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

// ─── Main MsmeTab component ──────────────────────────────────────────────────

export function MsmeTab({ me, onRefresh }: MsmeTabProps) {
  const [subTab, setSubTab] = useState<string>("dashboard")

  // Determine which sub-tabs to show based on activity type (Phase 2 addition).
  // For Phase 1.5, we show all 10 tabs. Phase 2 adds manufacturing + service tabs.
  const isManufacturing = me.tenant.msmeSubType === "manufacturing"
  const isServices = me.tenant.msmeSubType === "services"

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Building2 className="w-5 h-5 text-brand" />
        <h2 className="text-lg font-semibold">MSME ERP</h2>
        {me.tenant.msmeSubType && (
          <Badge variant="secondary" className="ml-2 capitalize">{me.tenant.msmeSubType}</Badge>
        )}
      </div>

      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList className="flex-wrap h-auto gap-1">
          <TabsTrigger value="dashboard" className="text-xs"><LayoutDashboard className="w-3 h-3 mr-1" />Dashboard</TabsTrigger>
          <TabsTrigger value="catalog" className="text-xs"><Package className="w-3 h-3 mr-1" />Catalog</TabsTrigger>
          <TabsTrigger value="price-lists" className="text-xs"><Tag className="w-3 h-3 mr-1" />Price Lists</TabsTrigger>
          <TabsTrigger value="inventory" className="text-xs"><Warehouse className="w-3 h-3 mr-1" />Inventory</TabsTrigger>
          <TabsTrigger value="gst" className="text-xs"><Receipt className="w-3 h-3 mr-1" />GST + TDS</TabsTrigger>
          <TabsTrigger value="banking" className="text-xs"><Landmark className="w-3 h-3 mr-1" />Banking</TabsTrigger>
          <TabsTrigger value="samadhaan" className="text-xs"><ShieldAlert className="w-3 h-3 mr-1" />Samadhaan</TabsTrigger>
          <TabsTrigger value="reports" className="text-xs"><FileBarChart className="w-3 h-3 mr-1" />Reports</TabsTrigger>
          <TabsTrigger value="branches" className="text-xs"><GitBranch className="w-3 h-3 mr-1" />Branches</TabsTrigger>
          <TabsTrigger value="asset-preview" className="text-xs"><Store className="w-3 h-3 mr-1" />ASSET Preview</TabsTrigger>
          {/* Phase 2 — Manufacturing tabs */}
          {isManufacturing && (
            <>
              <TabsTrigger value="bom" className="text-xs"><Boxes className="w-3 h-3 mr-1" />BOM + WO</TabsTrigger>
              <TabsTrigger value="shop-floor" className="text-xs"><Wrench className="w-3 h-3 mr-1" />Shop Floor</TabsTrigger>
              <TabsTrigger value="job-work" className="text-xs"><Factory className="w-3 h-3 mr-1" />Job Work</TabsTrigger>
            </>
          )}
          {/* Phase 2 — Service Provider tabs */}
          {isServices && (
            <>
              <TabsTrigger value="service-requests" className="text-xs"><ClipboardList className="w-3 h-3 mr-1" />Service Requests</TabsTrigger>
              <TabsTrigger value="timesheets" className="text-xs"><Clock className="w-3 h-3 mr-1" />Timesheets</TabsTrigger>
              <TabsTrigger value="projects" className="text-xs"><FolderKanban className="w-3 h-3 mr-1" />Projects</TabsTrigger>
              <TabsTrigger value="service-delivery" className="text-xs"><Truck className="w-3 h-3 mr-1" />Delivery</TabsTrigger>
            </>
          )}
          {/* Phase 2 — Common tabs */}
          <TabsTrigger value="payroll" className="text-xs"><Users className="w-3 h-3 mr-1" />Payroll</TabsTrigger>
          <TabsTrigger value="crm" className="text-xs"><Users className="w-3 h-3 mr-1" />CRM</TabsTrigger>
          <TabsTrigger value="ai-tools" className="text-xs"><Brain className="w-3 h-3 mr-1" />AI Tools</TabsTrigger>
        </TabsList>

        <TabsContent value="dashboard" className="mt-4">
          <DashboardSubTab me={me} />
        </TabsContent>
        <TabsContent value="catalog" className="mt-4">
          <CatalogSubTab me={me} onRefresh={onRefresh} />
        </TabsContent>
        <TabsContent value="price-lists" className="mt-4">
          <PriceListsSubTab me={me} />
        </TabsContent>
        <TabsContent value="inventory" className="mt-4">
          <InventorySubTab me={me} />
        </TabsContent>
        <TabsContent value="gst" className="mt-4">
          <GstTdsSubTab me={me} />
        </TabsContent>
        <TabsContent value="banking" className="mt-4">
          <BankingSubTab me={me} />
        </TabsContent>
        <TabsContent value="samadhaan" className="mt-4">
          <SamadhaanSubTab me={me} />
        </TabsContent>
        <TabsContent value="reports" className="mt-4">
          <ReportsSubTab me={me} />
        </TabsContent>
        <TabsContent value="branches" className="mt-4">
          <BranchesSubTab me={me} />
        </TabsContent>
        <TabsContent value="asset-preview" className="mt-4">
          <AssetPreviewSubTab me={me} />
        </TabsContent>
        {isManufacturing && (
          <>
            <TabsContent value="bom" className="mt-4">
              <BomSubTab me={me} />
            </TabsContent>
            <TabsContent value="shop-floor" className="mt-4">
              <ShopFloorSubTab me={me} />
            </TabsContent>
            <TabsContent value="job-work" className="mt-4">
              <JobWorkSubTab me={me} />
            </TabsContent>
          </>
        )}
        {isServices && (
          <>
            <TabsContent value="service-requests" className="mt-4">
              <ServiceRequestsSubTab me={me} />
            </TabsContent>
            <TabsContent value="timesheets" className="mt-4">
              <TimesheetsSubTab me={me} />
            </TabsContent>
            <TabsContent value="projects" className="mt-4">
              <ProjectsSubTab me={me} />
            </TabsContent>
            <TabsContent value="service-delivery" className="mt-4">
              <ServiceDeliverySubTab me={me} />
            </TabsContent>
          </>
        )}
        <TabsContent value="payroll" className="mt-4">
          <PayrollSubTab me={me} />
        </TabsContent>
        <TabsContent value="crm" className="mt-4">
          <CrmSubTab me={me} />
        </TabsContent>
        <TabsContent value="ai-tools" className="mt-4">
          <AiToolsSubTab me={me} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── 1. Dashboard sub-tab ─────────────────────────────────────────────────────

function DashboardSubTab({ me }: { me: MeResponse }) {
  const [data, setData] = useState<OwnerDashboard | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<OwnerDashboard>("/api/v1/msme/owner-dashboard").then(setData).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading dashboard…</div>
  if (!data) return <div className="py-10 text-center text-muted-foreground">No data available.</div>

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Today's Sales</p>
            <p className="text-2xl font-bold mt-1">{fmtINR(data.todaySales)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Today's Collections</p>
            <p className="text-2xl font-bold mt-1">{fmtINR(data.todayCollections)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Today's Expenses</p>
            <p className="text-2xl font-bold mt-1">{fmtINR(data.todayExpenses)}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-sm">Debtor Aging Summary</CardTitle></CardHeader>
        <CardContent>
          <div className="grid grid-cols-4 gap-2 text-center">
            <div><p className="text-xs text-muted-foreground">0-30 days</p><p className="text-lg font-semibold">{fmtINR(data.debtorAgingSummary["0-30"])}</p></div>
            <div><p className="text-xs text-muted-foreground">31-60 days</p><p className="text-lg font-semibold">{fmtINR(data.debtorAgingSummary["31-60"])}</p></div>
            <div><p className="text-xs text-muted-foreground">61-90 days</p><p className="text-lg font-semibold">{fmtINR(data.debtorAgingSummary["61-90"])}</p></div>
            <div><p className="text-xs text-muted-foreground">90+ days</p><p className="text-lg font-semibold text-red-600">{fmtINR(data.debtorAgingSummary["90+"])}</p></div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Top 5 SKUs Today</CardTitle></CardHeader>
          <CardContent>
            {data.top5SkusSoldToday.length === 0 ? (
              <p className="text-xs text-muted-foreground">No sales today.</p>
            ) : (
              <div className="space-y-1">
                {data.top5SkusSoldToday.map((s, i) => (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <span className="truncate">{s.name}</span>
                    <span className="font-medium">{s.qty} × {fmtINR(s.revenue)}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Low Stock Alerts</CardTitle></CardHeader>
          <CardContent>
            {data.lowStockAlerts.length === 0 ? (
              <p className="text-xs text-muted-foreground">All products well-stocked.</p>
            ) : (
              <div className="space-y-1">
                {data.lowStockAlerts.slice(0, 5).map((a, i) => (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <span className="truncate">{a.name}</span>
                    <Badge variant="destructive" className="text-xs">{a.currentStock} / {a.reorderLevel}</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {data.festivalsInNext30Days.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Festivals in Next 30 Days</CardTitle></CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {data.festivalsInNext30Days.map((f, i) => (
                <Badge key={i} variant="secondary" className="text-xs">
                  {f.name} ({f.daysLeft}d) — stock up: {f.recommendedStockupProducts.join(", ")}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── 2. Catalog sub-tab ────────────────────────────────────────────────────────

function CatalogSubTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreateCat, setShowCreateCat] = useState(false)
  const [showCreateProd, setShowCreateProd] = useState(false)
  const [search, setSearch] = useState("")

  const load = useCallback(() => {
    Promise.all([
      api.get<{ tree: Category[] }>("/api/v1/msme/categories"),
      api.get<{ products: Product[] }>("/api/v1/msme/products?pageSize=50"),
    ]).then(([catRes, prodRes]) => {
      setCategories(catRes.tree)
      setProducts(prodRes.products)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading catalog…</div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Input
          placeholder="Search products…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs"
        />
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setShowCreateCat(true)}>
            <Plus className="w-3 h-3 mr-1" />Category
          </Button>
          <Button size="sm" onClick={() => setShowCreateProd(true)}>
            <Plus className="w-3 h-3 mr-1" />Product
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="md:col-span-1">
          <CardHeader><CardTitle className="text-sm">Categories</CardTitle></CardHeader>
          <CardContent>
            {categories.length === 0 ? (
              <p className="text-xs text-muted-foreground">No categories yet. Create one to get started.</p>
            ) : (
              <CategoryTree categories={categories} />
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader><CardTitle className="text-sm">Products ({products.length})</CardTitle></CardHeader>
          <CardContent>
            {products.length === 0 ? (
              <p className="text-xs text-muted-foreground">No products yet. Create one to get started.</p>
            ) : (
              <div className="space-y-1 max-h-[60vh] overflow-y-auto">
                {products.filter(p => p.name.toLowerCase().includes(search.toLowerCase())).map(p => (
                  <div key={p.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                    <div>
                      <p className="font-medium">{p.name}</p>
                      <p className="text-muted-foreground">{p.category?.name || "Uncategorized"} • {p.brand || "No brand"}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold">{fmtINR(p.salePrice)}</p>
                      <p className="text-muted-foreground text-[10px]">{p.hsnCode || "No HSN"} • GST {p.gstRate ?? 0}%</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {showCreateCat && <CreateCategoryDialog onClose={() => { setShowCreateCat(false); load() }} />}
      {showCreateProd && <CreateProductDialog categories={categories} onClose={() => { setShowCreateProd(false); load() }} />}
    </div>
  )
}

function CategoryTree({ categories, level = 0 }: { categories: Category[]; level?: number }) {
  return (
    <div className={level > 0 ? "ml-3 border-l pl-2" : ""}>
      {categories.map(c => (
        <div key={c.id} className="py-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">{c.name}</span>
            <span className="text-muted-foreground text-[10px]">{c.productCount}p / {c.serviceCount}s</span>
          </div>
          {c.children.length > 0 && <CategoryTree categories={c.children} level={level + 1} />}
        </div>
      ))}
    </div>
  )
}

function CreateCategoryDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("")
  const [parentId, setParentId] = useState("")
  const [hsn, setHsn] = useState("")
  const [gst, setGst] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/msme/categories", {
        name, parentId: parentId || undefined,
        defaultHsnCode: hsn || undefined, defaultGstRate: gst ? parseFloat(gst) : undefined,
      })
      toast.success("Category created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed to create category") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Create Category</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Textile" /></div>
          <div><Label>Parent Category (optional — leave blank for root)</Label><Input value={parentId} onChange={e => setParentId(e.target.value)} placeholder="Category ID" /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Default HSN</Label><Input value={hsn} onChange={e => setHsn(e.target.value)} placeholder="e.g. 5405" /></div>
            <div><Label>Default GST %</Label><Input value={gst} onChange={e => setGst(e.target.value)} placeholder="e.g. 5" /></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !name}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CreateProductDialog({ categories, onClose }: { categories: Category[]; onClose: () => void }) {
  const [name, setName] = useState("")
  const [categoryId, setCategoryId] = useState("")
  const [salePrice, setSalePrice] = useState("")
  const [mrp, setMrp] = useState("")
  const [hsn, setHsn] = useState("")
  const [gst, setGst] = useState("")
  const [unit, setUnit] = useState("piece")
  const [saving, setSaving] = useState(false)

  // Flatten categories for the dropdown.
  const flatCategories: Array<{ id: string; name: string; level: number }> = []
  function flatten(cats: Category[], level: number) {
    for (const c of cats) {
      flatCategories.push({ id: c.id, name: c.name, level })
      flatten(c.children, level + 1)
    }
  }
  flatten(categories, 1)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/msme/products", {
        name, categoryId, salePrice: parseFloat(salePrice),
        mrp: mrp ? parseFloat(mrp) : undefined,
        hsnCode: hsn || undefined, gstRate: gst ? parseFloat(gst) : undefined,
        unitOfMeasure: unit,
      })
      toast.success("Product created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed to create product") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Create Product</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Banarasi Saree" /></div>
          <div>
            <Label>Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
              <SelectContent>
                {flatCategories.map(c => (
                  <SelectItem key={c.id} value={c.id} style={{ paddingLeft: `${c.level * 12}px` }}>
                    {"— ".repeat(c.level - 1)}{c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Sale Price (₹)</Label><Input value={salePrice} onChange={e => setSalePrice(e.target.value)} type="number" /></div>
            <div><Label>MRP (₹)</Label><Input value={mrp} onChange={e => setMrp(e.target.value)} type="number" /></div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div><Label>HSN</Label><Input value={hsn} onChange={e => setHsn(e.target.value)} placeholder="5405" /></div>
            <div><Label>GST %</Label><Input value={gst} onChange={e => setGst(e.target.value)} placeholder="5" /></div>
            <div><Label>Unit</Label><Input value={unit} onChange={e => setUnit(e.target.value)} placeholder="piece" /></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !name || !categoryId || !salePrice}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── 3. Price Lists sub-tab ────────────────────────────────────────────────────

function PriceListsSubTab({ me }: { me: MeResponse }) {
  const [priceLists, setPriceLists] = useState<PriceList[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<{ priceLists: PriceList[] }>("/api/v1/msme/price-lists").then(r => setPriceLists(r.priceLists)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading price lists…</div>

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Price Lists ({priceLists.length})</CardTitle></CardHeader>
      <CardContent>
        {priceLists.length === 0 ? (
          <p className="text-xs text-muted-foreground">No price lists yet. Create customer-segment-based pricing for your products + services.</p>
        ) : (
          <div className="space-y-1">
            {priceLists.map(pl => (
              <div key={pl.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                <div>
                  <p className="font-medium">{pl.name} <Badge variant="outline" className="text-[10px] ml-1">{pl.customerSegment}</Badge></p>
                  <p className="text-muted-foreground">{pl.product?.name || pl.service?.name}</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold">{fmtINR(pl.computedPrice)}</p>
                  <p className="text-muted-foreground text-[10px]">{pl.discountType} {pl.discountValue} • min qty {pl.minOrderQty}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── 4. Inventory sub-tab ──────────────────────────────────────────────────────

function InventorySubTab({ me }: { me: MeResponse }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Multi-Branch Inventory</CardTitle></CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">
          Inventory management reuses the existing kirana inventory tab. This sub-tab shows a consolidated view across branches.
          Use the &ldquo;Branches&rdquo; sub-tab to manage individual branches. Phase 2 will add per-branch stock views here.
        </p>
      </CardContent>
    </Card>
  )
}

// ─── 5. GST + TDS sub-tab ───────────────────────────────────────────────────────

function GstTdsSubTab({ me }: { me: MeResponse }) {
  const [challans, setChallans] = useState<TdsChallan[]>([])
  const [loading, setLoading] = useState(true)
  const [showDeduct, setShowDeduct] = useState(false)

  useEffect(() => {
    api.get<{ challans: TdsChallan[] }>("/api/v1/msme/tds/challans").then(r => setChallans(r.challans)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading TDS challans…</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center justify-between">
            TDS Challans ({challans.length})
            <Button size="sm" onClick={() => setShowDeduct(true)}><Plus className="w-3 h-3 mr-1" />Deduct TDS</Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {challans.length === 0 ? (
            <p className="text-xs text-muted-foreground">No TDS challans yet. Deduct TDS when paying suppliers.</p>
          ) : (
            <div className="space-y-1">
              {challans.map(c => (
                <div key={c.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{c.sectionCode} — {c.sectionName}</p>
                    <p className="text-muted-foreground">{c.challanNumber} • {fmtDate(c.challanDate)}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold text-red-600">{fmtINR(c.tdsAmount)}</p>
                    <p className="text-muted-foreground text-[10px]">on {fmtINR(c.totalAmount)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {showDeduct && <DeductTdsDialog onClose={() => { setShowDeduct(false); window.location.reload() }} />}
    </div>
  )
}

function DeductTdsDialog({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState("194C")
  const [name, setName] = useState("")
  const [amount, setAmount] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/msme/tds/challans", {
        sectionCode: section, deducteeName: name, amountPaid: parseFloat(amount),
      })
      toast.success("TDS deducted")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Deduct TDS</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Section</Label>
            <Select value={section} onValueChange={setSection}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(TDS_SECTIONS).map(([code, info]) => (
                  <SelectItem key={code} value={code}>{code} — {info.sectionName} ({info.ratePct}%)</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div><Label>Deductee Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Supplier name" /></div>
          <div><Label>Amount Paid (₹)</Label><Input value={amount} onChange={e => setAmount(e.target.value)} type="number" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !name || !amount}>{saving ? "Saving…" : "Deduct"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── 6. Banking sub-tab ────────────────────────────────────────────────────────

function BankingSubTab({ me }: { me: MeResponse }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Banking Reconciliation</CardTitle></CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">
          Banking reuses the existing kirana banking tab (BankAccount + CashbankTransaction). NEFT/RTGS reconciliation + cheque printing are available in the main &ldquo;Kirana Ops&rdquo; tab for retail tenants.
        </p>
      </CardContent>
    </Card>
  )
}

// ─── 7. Samadhaan sub-tab ───────────────────────────────────────────────────────

function SamadhaanSubTab({ me }: { me: MeResponse }) {
  const [delayedReceipts, setDelayedReceipts] = useState<any[]>([])
  const [delayedPayments, setDelayedPayments] = useState<any[]>([])
  const [filings, setFilings] = useState<SamadhaanFiling[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get<{ delayedReceipts: any[] }>("/api/v1/msme/samadhaan/delayed-receipts").catch(() => ({ delayedReceipts: [] })),
      api.get<{ delayedPayments: any[] }>("/api/v1/msme/samadhaan/delayed-payments").catch(() => ({ delayedPayments: [] })),
    ]).then(([r, p]) => {
      setDelayedReceipts(r.delayedReceipts || [])
      setDelayedPayments(p.delayedPayments || [])
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading Samadhaan…</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4 text-orange-500" />Delayed Receipts (you are the supplier)</CardTitle></CardHeader>
        <CardContent>
          {delayedReceipts.length === 0 ? (
            <p className="text-xs text-muted-foreground">No delayed receipts. All invoices paid on time.</p>
          ) : (
            <div className="space-y-1">
              {delayedReceipts.map((r, i) => (
                <div key={i} className="flex items-center justify-between p-2 rounded bg-orange-50 text-xs">
                  <div>
                    <p className="font-medium">{r.customerName}</p>
                    <p className="text-muted-foreground">{r.delayDays} days late • {fmtINR(r.invoiceAmount)}</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold text-red-600">Claim: {fmtINR(r.totalClaim)}</p>
                    <Button size="sm" variant="outline" className="mt-1 h-7 text-xs" onClick={async () => {
                      try {
                        await api.post("/api/v1/msme/samadhaan/form-457", { referenceInvoiceId: r.invoiceId })
                        toast.success("Form 457 filed")
                      } catch (e: any) { toast.error(e?.message || "Failed") }
                    }}>File Form 457</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4 text-red-500" />Delayed Payments (you are the buyer)</CardTitle></CardHeader>
        <CardContent>
          {delayedPayments.length === 0 ? (
            <p className="text-xs text-muted-foreground">No delayed payments. All supplier bills paid on time.</p>
          ) : (
            <div className="space-y-1">
              {delayedPayments.map((p, i) => (
                <div key={i} className="flex items-center justify-between p-2 rounded bg-red-50 text-xs">
                  <div>
                    <p className="font-medium">{p.supplierName}</p>
                    <p className="text-muted-foreground">{p.delayDays} days late • {fmtINR(p.invoiceAmount)}</p>
                  </div>
                  <Badge variant="destructive" className="text-xs">Section 43B(h) risk</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── 8. Reports sub-tab ───────────────────────────────────────────────────────

function ReportsSubTab({ me }: { me: MeResponse }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Multi-Branch Reports</CardTitle></CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">
          Consolidated P&L + GSTR + inventory across branches. Use the date range picker to select a period. Phase 2 will add per-branch attribution.
        </p>
      </CardContent>
    </Card>
  )
}

// ─── 9. Branches sub-tab ───────────────────────────────────────────────────────

function BranchesSubTab({ me }: { me: MeResponse }) {
  const [branches, setBranches] = useState<Branch[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)

  const load = useCallback(() => {
    api.get<{ branches: Branch[] }>("/api/v1/msme/branches").then(r => setBranches(r.branches)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading branches…</div>

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm flex items-center justify-between">
          Branches ({branches.length})
          <Button size="sm" onClick={() => setShowCreate(true)}><Plus className="w-3 h-3 mr-1" />Add Branch</Button>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {branches.length === 0 ? (
          <p className="text-xs text-muted-foreground">No branches yet. Create a factory / sales office / godown.</p>
        ) : (
          <div className="space-y-1">
            {branches.map(b => (
              <div key={b.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                <div>
                  <p className="font-medium">{b.name} <Badge variant="outline" className="text-[10px] ml-1">{b.branchCode}</Badge></p>
                  <p className="text-muted-foreground">{b.branchType} • {b.state || "No state"}</p>
                </div>
                <div className="text-right">
                  {b.gstin && <p className="text-muted-foreground text-[10px]">GSTIN: {b.gstin}</p>}
                  {b.contactPerson && <p className="text-muted-foreground text-[10px]">{b.contactPerson}</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
      {showCreate && <CreateBranchDialog onClose={() => { setShowCreate(false); load() }} />}
    </Card>
  )
}

function CreateBranchDialog({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [type, setType] = useState("factory")
  const [state, setState] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/msme/branches", { branchCode: code, name, branchType: type, state: state || undefined })
      toast.success("Branch created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Create Branch</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Branch Code</Label><Input value={code} onChange={e => setCode(e.target.value)} placeholder="BR-001" /></div>
          <div><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Pune Factory" /></div>
          <div>
            <Label>Type</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {BRANCH_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div><Label>State</Label><Input value={state} onChange={e => setState(e.target.value)} placeholder="Maharashtra" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !code || !name}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── 10. ASSET Preview sub-tab ──────────────────────────────────────────────────

function AssetPreviewSubTab({ me }: { me: MeResponse }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">ASSET Catalog Preview</CardTitle></CardHeader>
      <CardContent>
        <p className="text-xs text-muted-foreground">
          This is a read-only preview of how your catalog will appear on the ASSET app. Phase 3 will add the &ldquo;Publish to ASSET&rdquo; button that creates MsmeEcomListing rows from your products + services.
        </p>
      </CardContent>
    </Card>
  )
}

// ─── Phase 2: Manufacturing sub-tabs (wired to real APIs) ───────────────────────

function BomSubTab({ me }: { me: MeResponse }) {
  const [boms, setBoms] = useState<any[]>([])
  const [workOrders, setWorkOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreateBom, setShowCreateBom] = useState(false)
  const [showCreateWo, setShowCreateWo] = useState(false)

  useEffect(() => {
    Promise.all([
      api.get<{ boms?: any[] }>("/api/v1/msme/boms").catch(() => ({ boms: [] })),
      api.get<{ workOrders?: any[] }>("/api/v1/msme/work-orders").catch(() => ({ workOrders: [] })),
    ]).then(([b, w]) => {
      setBoms(b.boms || [])
      setWorkOrders(w.workOrders || [])
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading BOM + work orders…</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center justify-between">
            BOMs ({boms.length})
            <Button size="sm" onClick={() => setShowCreateBom(true)}><Plus className="w-3 h-3 mr-1" />Create BOM</Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {boms.length === 0 ? (
            <p className="text-xs text-muted-foreground">No BOMs yet. Create one to start manufacturing.</p>
          ) : (
            <div className="space-y-1">
              {boms.map(b => (
                <div key={b.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{b.name} <Badge variant="outline" className="text-[10px] ml-1">{b.bomCode}</Badge></p>
                    <p className="text-muted-foreground text-[10px]">Revision {b.revision} • {b._count?.workOrders || 0} work orders</p>
                  </div>
                  <p className="font-semibold">{fmtINR(b.standardCost)}/unit</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center justify-between">
            Work Orders ({workOrders.length})
            <Button size="sm" onClick={() => setShowCreateWo(true)}><Plus className="w-3 h-3 mr-1" />Create WO</Button>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {workOrders.length === 0 ? (
            <p className="text-xs text-muted-foreground">No work orders yet.</p>
          ) : (
            <div className="space-y-1">
              {workOrders.map(w => (
                <div key={w.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{w.woNumber} <Badge variant="outline" className="text-[10px] ml-1">{w.status}</Badge></p>
                    <p className="text-muted-foreground text-[10px]">{w.bom?.name || "Unknown BOM"} • {w.completedQty}/{w.plannedQty} done</p>
                  </div>
                  <p className="text-muted-foreground text-[10px]">{w._count?.shopFloorEntries || 0} entries</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {showCreateBom && <CreateBomDialog onClose={() => { setShowCreateBom(false); window.location.reload() }} />}
      {showCreateWo && <CreateWorkOrderDialog boms={boms} onClose={() => { setShowCreateWo(false); window.location.reload() }} />}
    </div>
  )
}

function CreateBomDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("")
  const [productId, setProductId] = useState("")
  const [components, setComponents] = useState("")
  const [labourCost, setLabourCost] = useState("0")
  const [overheadCost, setOverheadCost] = useState("0")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      let parsedComponents = []
      try { parsedComponents = JSON.parse(components) } catch {
        // If not valid JSON, treat as empty.
        parsedComponents = []
      }
      await api.post("/api/v1/msme/boms", {
        name, productId,
        components: parsedComponents,
        labourCost: parseFloat(labourCost),
        overheadCost: parseFloat(overheadCost),
      })
      toast.success("BOM created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Create BOM</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Widget A BOM" /></div>
          <div><Label>Product (InventoryItem ID)</Label><Input value={productId} onChange={e => setProductId(e.target.value)} placeholder="Inventory item ID" /></div>
          <div>
            <Label>Components (JSON)</Label>
            <Textarea value={components} onChange={e => setComponents(e.target.value)} placeholder='[{"itemId":"xxx","qty":4,"unitCost":5}]' className="font-mono text-xs" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Labour Cost (₹)</Label><Input value={labourCost} onChange={e => setLabourCost(e.target.value)} type="number" /></div>
            <div><Label>Overhead Cost (₹)</Label><Input value={overheadCost} onChange={e => setOverheadCost(e.target.value)} type="number" /></div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !name || !productId}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CreateWorkOrderDialog({ boms, onClose }: { boms: any[]; onClose: () => void }) {
  const [bomId, setBomId] = useState("")
  const [plannedQty, setPlannedQty] = useState("100")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/msme/work-orders", {
        bomId, plannedQty: parseFloat(plannedQty), startDate: new Date().toISOString(),
      })
      toast.success("Work order created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Create Work Order</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>BOM</Label>
            <Select value={bomId} onValueChange={setBomId}>
              <SelectTrigger><SelectValue placeholder="Select BOM" /></SelectTrigger>
              <SelectContent>
                {boms.map(b => <SelectItem key={b.id} value={b.id}>{b.name} ({b.bomCode})</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div><Label>Planned Quantity</Label><Input value={plannedQty} onChange={e => setPlannedQty(e.target.value)} type="number" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !bomId}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ShopFloorSubTab({ me }: { me: MeResponse }) {
  const [workOrders, setWorkOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<{ workOrders?: any[] }>("/api/v1/msme/work-orders?status=in_progress").then(r => setWorkOrders(r.workOrders || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading shop floor…</div>

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">In-Progress Work Orders ({workOrders.length})</CardTitle></CardHeader>
      <CardContent>
        {workOrders.length === 0 ? (
          <p className="text-xs text-muted-foreground">No in-progress work orders. Create one from the BOM tab.</p>
        ) : (
          <div className="space-y-1">
            {workOrders.map(w => (
              <div key={w.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                <div>
                  <p className="font-medium">{w.woNumber} — {w.bom?.name}</p>
                  <p className="text-muted-foreground text-[10px]">{w.completedQty}/{w.plannedQty} completed • {w.rejectedQty} rejected</p>
                </div>
                <Badge variant="secondary" className="text-xs">{w.status}</Badge>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function JobWorkSubTab({ me }: { me: MeResponse }) {
  const [jwos, setJwos] = useState<any[]>([])
  const [outstanding, setOutstanding] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get<{ jobWorkOrders?: any[] }>("/api/v1/msme/job-work-orders").catch(() => ({ jobWorkOrders: [] })),
      api.get<{ jobWorkOrders?: any[] }>("/api/v1/msme/job-work-outstanding").catch(() => ({ jobWorkOrders: [] })),
    ]).then(([a, b]) => {
      setJwos(a.jobWorkOrders || [])
      setOutstanding(b.jobWorkOrders || [])
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading job work…</div>

  return (
    <div className="space-y-4">
      {outstanding.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4 text-orange-500" />Outstanding ({outstanding.length})</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-1">
              {outstanding.map(j => (
                <div key={j.id} className="flex items-center justify-between p-2 rounded bg-orange-50 text-xs">
                  <div>
                    <p className="font-medium">{j.jwoNumber} — {j.jobWorkerName}</p>
                    <p className="text-muted-foreground text-[10px]">Issued: {fmtDate(j.materialIssuedAt)} • Charges: {fmtINR(j.jobCharges)}</p>
                  </div>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={async () => {
                    try {
                      const r = await api.post(`/api/v1/msme/job-work-orders/${j.id}/57f4-challan`)
                      toast.success(`57F4 challan: ${r.challanNumber}`)
                    } catch (e: any) { toast.error(e?.message || "Failed") }
                  }}>57F4 Challan</Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle className="text-sm">All Job Work Orders ({jwos.length})</CardTitle></CardHeader>
        <CardContent>
          {jwos.length === 0 ? (
            <p className="text-xs text-muted-foreground">No job work orders yet.</p>
          ) : (
            <div className="space-y-1">
              {jwos.map(j => (
                <div key={j.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{j.jwoNumber} — {j.jobWorkerName}</p>
                    <p className="text-muted-foreground text-[10px]">{j.status} • Charges: {fmtINR(j.jobCharges)}</p>
                  </div>
                  <Badge variant="outline" className="text-xs">{j.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Phase 2: Service Provider sub-tabs (wired to real APIs) ──────────────────

function ServiceRequestsSubTab({ me }: { me: MeResponse }) {
  const [requests, setRequests] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [filter, setFilter] = useState("")

  useEffect(() => {
    api.get<{ serviceRequests?: any[] }>("/api/v1/msme/service-requests").then(r => setRequests(r.serviceRequests || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading service requests…</div>

  const filtered = filter ? requests.filter(r => r.status === filter) : requests
  const statusColors: Record<string, string> = {
    open: "bg-blue-100 text-blue-700",
    assigned: "bg-cyan-100 text-cyan-700",
    in_progress: "bg-orange-100 text-orange-700",
    on_hold: "bg-yellow-100 text-yellow-700",
    resolved: "bg-green-100 text-green-700",
    closed: "bg-gray-100 text-gray-700",
    reopened: "bg-red-100 text-red-700",
    cancelled: "bg-gray-100 text-gray-500",
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Select value={filter} onValueChange={setFilter}>
          <SelectTrigger className="max-w-[200px]"><SelectValue placeholder="All statuses" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="">All statuses</SelectItem>
            <SelectItem value="open">Open</SelectItem>
            <SelectItem value="assigned">Assigned</SelectItem>
            <SelectItem value="in_progress">In Progress</SelectItem>
            <SelectItem value="on_hold">On Hold</SelectItem>
            <SelectItem value="resolved">Resolved</SelectItem>
            <SelectItem value="closed">Closed</SelectItem>
          </SelectContent>
        </Select>
        <Button size="sm" onClick={() => setShowCreate(true)}><Plus className="w-3 h-3 mr-1" />New Request</Button>
      </div>

      <Card>
        <CardContent className="p-2">
          {filtered.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">No service requests. Create one to get started.</p>
          ) : (
            <div className="space-y-1">
              {filtered.map(r => (
                <div key={r.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{r.serviceRequestId} — {r.title}</p>
                    <p className="text-muted-foreground text-[10px]">{r.customerName} • {r.priority} priority</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {(r.slaResponseBreached || r.slaResolutionBreached) && (
                      <Badge variant="destructive" className="text-[10px]">SLA breached</Badge>
                    )}
                    <Badge className={`text-[10px] ${statusColors[r.status] || ""}`}>{r.status}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {showCreate && <CreateServiceRequestDialog onClose={() => { setShowCreate(false); window.location.reload() }} />}
    </div>
  )
}

function CreateServiceRequestDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [priority, setPriority] = useState("medium")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/msme/service-requests", { title, customerName, priority, description })
      toast.success("Service request created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New Service Request</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Title</Label><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Fix server issue" /></div>
          <div><Label>Customer Name</Label><Input value={customerName} onChange={e => setCustomerName(e.target.value)} /></div>
          <div>
            <Label>Priority</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div><Label>Description</Label><Textarea value={description} onChange={e => setDescription(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !title || !customerName}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TimesheetsSubTab({ me }: { me: MeResponse }) {
  const [timesheets, setTimesheets] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<{ timesheets?: any[] }>("/api/v1/msme/timesheets").then(r => setTimesheets(r.timesheets || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading timesheets…</div>

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Recent Timesheets ({timesheets.length})</CardTitle></CardHeader>
      <CardContent>
        {timesheets.length === 0 ? (
          <p className="text-xs text-muted-foreground">No timesheets logged yet.</p>
        ) : (
          <div className="space-y-1">
            {timesheets.slice(0, 20).map(t => (
              <div key={t.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                <div>
                  <p className="font-medium">{t.employeeName} — {t.activityDescription || "No description"}</p>
                  <p className="text-muted-foreground text-[10px]">{fmtDate(t.date)} • {t.durationMinutes}min {t.billable ? "(billable)" : ""}</p>
                </div>
                <div className="text-right">
                  {t.billable && <Badge variant={t.billed ? "secondary" : "default"} className="text-[10px]">{t.billed ? "Billed" : "Unbilled"}</Badge>}
                  {t.billingRatePerHour && <p className="text-muted-foreground text-[10px] mt-1">{fmtINR(t.billingRatePerHour)}/hr</p>}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function ProjectsSubTab({ me }: { me: MeResponse }) {
  const [projects, setProjects] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)

  useEffect(() => {
    api.get<{ projects?: any[] }>("/api/v1/msme/projects").then(r => setProjects(r.projects || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading projects…</div>

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setShowCreate(true)}><Plus className="w-3 h-3 mr-1" />New Project</Button>
      </div>

      <Card>
        <CardContent className="p-2">
          {projects.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">No projects yet.</p>
          ) : (
            <div className="space-y-1">
              {projects.map(p => (
                <div key={p.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{p.projectNumber} — {p.title}</p>
                    <p className="text-muted-foreground text-[10px]">{p.customerName} • {p._count?.milestones || 0} milestones • {p._count?.timesheets || 0} timesheets</p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">{fmtINR(p.totalContractValue)}</p>
                    <Badge variant="outline" className="text-[10px] mt-1">{p.status}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {showCreate && <CreateProjectDialog onClose={() => { setShowCreate(false); window.location.reload() }} />}
    </div>
  )
}

function CreateProjectDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [totalContractValue, setTotalContractValue] = useState("")
  const [advanceReceived, setAdvanceReceived] = useState("0")
  const [milestones, setMilestones] = useState("[]")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      let parsedMilestones = []
      try { parsedMilestones = JSON.parse(milestones) } catch {}
      await api.post("/api/v1/msme/projects", {
        title, customerName,
        totalContractValue: parseFloat(totalContractValue),
        advanceReceived: parseFloat(advanceReceived),
        startDate: new Date().toISOString(),
        milestones: parsedMilestones,
      })
      toast.success("Project created")
      onClose()
    } catch (e: any) { toast.error(e?.message || "Failed") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New Project</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Title</Label><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Web App Development" /></div>
          <div><Label>Customer Name</Label><Input value={customerName} onChange={e => setCustomerName(e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-2">
            <div><Label>Contract Value (₹)</Label><Input value={totalContractValue} onChange={e => setTotalContractValue(e.target.value)} type="number" /></div>
            <div><Label>Advance Received (₹)</Label><Input value={advanceReceived} onChange={e => setAdvanceReceived(e.target.value)} type="number" /></div>
          </div>
          <div>
            <Label>Milestones (JSON array)</Label>
            <Textarea value={milestones} onChange={e => setMilestones(e.target.value)} placeholder='[{"name":"Kickoff","paymentPct":25}]' className="font-mono text-xs" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !title || !customerName || !totalContractValue}>{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ServiceDeliverySubTab({ me }: { me: MeResponse }) {
  const [deliveries, setDeliveries] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<{ deliveries?: any[] }>("/api/v1/msme/service-deliveries").then(r => setDeliveries(r.deliveries || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading deliveries…</div>

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Service Deliveries ({deliveries.length})</CardTitle></CardHeader>
      <CardContent>
        {deliveries.length === 0 ? (
          <p className="text-xs text-muted-foreground">No deliveries recorded yet.</p>
        ) : (
          <div className="space-y-1">
            {deliveries.map(d => (
              <div key={d.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                <div>
                  <p className="font-medium">{d.deliveredByName} — {d.serviceRequest?.title || "Unknown"}</p>
                  <p className="text-muted-foreground text-[10px]">{fmtDate(d.deliveredAt)} • {d.location || "No location"}</p>
                  {d.deliveryNotes && <p className="text-muted-foreground text-[10px]">{d.deliveryNotes}</p>}
                </div>
                <Badge variant="outline" className="text-xs">{d.status}</Badge>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Phase 2: Common sub-tabs (wired to real APIs) ─────────────────────────────

function PayrollSubTab({ me }: { me: MeResponse }) {
  const [runs, setRuns] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.get<{ runs?: any[] }>("/api/v1/msme/payroll/runs").then(r => setRuns(r.runs || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading payroll…</div>

  return (
    <Card>
      <CardHeader><CardTitle className="text-sm">Payroll Runs ({runs.length})</CardTitle></CardHeader>
      <CardContent>
        {runs.length === 0 ? (
          <p className="text-xs text-muted-foreground">No payroll runs yet. Create one to process monthly salaries with PF, ESI, PT, and TDS.</p>
        ) : (
          <div className="space-y-1">
            {runs.map(r => (
              <div key={r.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                <div>
                  <p className="font-medium">Month {r.month} FY {r.fy} <Badge variant="outline" className="text-[10px] ml-1">{r.status}</Badge></p>
                  <p className="text-muted-foreground text-[10px]">{r.employeeCount} employees • PF {fmtINR(r.totalPf)} • ESI {fmtINR(r.totalEsi)}</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold">{fmtINR(r.totalGross)}</p>
                  <p className="text-muted-foreground text-[10px]">Net: {fmtINR(r.totalNet)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function CrmSubTab({ me }: { me: MeResponse }) {
  const [debtorAging, setDebtorAging] = useState<any>(null)
  const [topDebtors, setTopDebtors] = useState<any[]>([])
  const [ltv, setLtv] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get<{ buckets?: any }>("/api/v1/msme/crm/debtor-aging").catch(() => ({})),
      api.get<{ debtors?: any[] }>("/api/v1/msme/crm/top-debtors").catch(() => ({})),
      api.get<{ ltv?: any[] }>("/api/v1/msme/crm/ltv").catch(() => ({})),
    ]).then(([a, b, c]) => {
      setDebtorAging(a.buckets || null)
      setTopDebtors(b.debtors || [])
      setLtv(c.ltv || [])
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading CRM…</div>

  return (
    <div className="space-y-4">
      {debtorAging && (
        <Card>
          <CardHeader><CardTitle className="text-sm">Debtor Aging Summary</CardTitle></CardHeader>
          <CardContent>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div><p className="text-xs text-muted-foreground">0-30</p><p className="text-sm font-semibold">{fmtINR(debtorAging["0-30"] || 0)}</p></div>
              <div><p className="text-xs text-muted-foreground">31-60</p><p className="text-sm font-semibold">{fmtINR(debtorAging["31-60"] || 0)}</p></div>
              <div><p className="text-xs text-muted-foreground">61-90</p><p className="text-sm font-semibold">{fmtINR(debtorAging["61-90"] || 0)}</p></div>
              <div><p className="text-xs text-muted-foreground">90+</p><p className="text-sm font-semibold text-red-600">{fmtINR(debtorAging["90+"] || 0)}</p></div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Top Debtors ({topDebtors.length})</CardTitle></CardHeader>
          <CardContent>
            {topDebtors.length === 0 ? <p className="text-xs text-muted-foreground">No debtors with outstanding.</p> : (
              <div className="space-y-1">
                {topDebtors.slice(0, 5).map((d, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span className="truncate">{d.name}</span><span className="font-medium">{fmtINR(d.total)}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">Customer LTV ({ltv.length})</CardTitle></CardHeader>
          <CardContent>
            {ltv.length === 0 ? <p className="text-xs text-muted-foreground">No LTV data. Run recompute.</p> : (
              <div className="space-y-1">
                {ltv.slice(0, 5).map((c, i) => (
                  <div key={i} className="flex justify-between text-xs">
                    <span className="truncate">{c.totalRevenue > 0 ? `Contact ${c.contactId.slice(-6)}` : "—"}</span>
                    <Badge variant="outline" className="text-[10px]">{c.ltvTier}</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function AiToolsSubTab({ me }: { me: MeResponse }) {
  const [pendingOcr, setPendingOcr] = useState<any[]>([])
  const [waCommands, setWaCommands] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get<{ pending?: any[] }>("/api/v1/msme/invoice-ocr/pending").catch(() => ({})),
      api.get<{ history?: any[] }>("/api/v1/msme/whatsapp-accounting/history").catch(() => ({})),
    ]).then(([o, w]) => {
      setPendingOcr(o.pending || [])
      setWaCommands(w.history || [])
    }).finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="py-10 text-center text-muted-foreground">Loading AI tools…</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-sm">Invoice OCR — Pending Review ({pendingOcr.length})</CardTitle></CardHeader>
        <CardContent>
          {pendingOcr.length === 0 ? (
            <p className="text-xs text-muted-foreground">No pending OCR. Upload a bill photo to extract GSTIN, HSN, and amounts automatically.</p>
          ) : (
            <div className="space-y-1">
              {pendingOcr.slice(0, 5).map(o => (
                <div key={o.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{o.extractedGstin || "No GSTIN extracted"}</p>
                    <p className="text-muted-foreground text-[10px]">Inv: {o.extractedInvoiceNo || "—"} • {fmtINR(o.extractedGrandTotal || 0)} • Confidence: {Math.round((o.confidenceScore || 0) * 100)}%</p>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="default" className="h-7 text-xs" onClick={async () => {
                      try { await api.post(`/api/v1/msme/invoice-ocr/${o.id}/approve`); toast.success("Approved"); window.location.reload() }
                      catch (e: any) { toast.error(e?.message) }
                    }}>Approve</Button>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={async () => {
                      try { await api.post(`/api/v1/msme/invoice-ocr/${o.id}/reject`); toast.success("Rejected"); window.location.reload() }
                      catch (e: any) { toast.error(e?.message) }
                    }}>Reject</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-sm">WhatsApp Accounting Commands ({waCommands.length})</CardTitle></CardHeader>
        <CardContent>
          {waCommands.length === 0 ? (
            <p className="text-xs text-muted-foreground">No WhatsApp commands yet. Send "Sold ₹5000 to Acme Corp" to your business WhatsApp number.</p>
          ) : (
            <div className="space-y-1">
              {waCommands.slice(0, 10).map(c => (
                <div key={c.id} className="flex items-center justify-between p-2 rounded hover:bg-accent text-xs">
                  <div>
                    <p className="font-medium">{c.rawCommand}</p>
                    <p className="text-muted-foreground text-[10px]">{c.parsedType} → {c.status}</p>
                  </div>
                  <Badge variant={c.status === "executed" ? "default" : c.status === "failed" ? "destructive" : "secondary"} className="text-[10px]">{c.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Phase 2 placeholder component (kept for backward compat) ─────────────────

function Phase2Placeholder({ title, desc, icon: Icon }: { title: string; desc: string; icon: any }) {
  return (
    <Card>
      <CardContent className="p-8 text-center">
        <Icon className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">{desc}</p>
      </CardContent>
    </Card>
  )
}
