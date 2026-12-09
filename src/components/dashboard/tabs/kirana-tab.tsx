"use client"

// ─────────────────────────────────────────────────────────────────────────────
// Kirana Ops Tab — Super POS + BizzAI + bharatshop port (Task 5-kirana-frontend)
// ─────────────────────────────────────────────────────────────────────────────
// 11 sub-views:
//   1. Home      — daily AI briefing + 4 stat tiles + quick actions + recent sales
//   2. Inventory — product CRUD + stock adjust + label printer
//   3. Sell      — POS: barcode scanner input + product grid + cart + UPI link
//   4. Scanner   — bill-image upload + glm-4v extraction + confirm-to-inventory
//   5. Bills     — list of BillScan rows + detail dialog
//   6. Customers — list + khaata ledger + settle due
//   7. Returns   — 3-step wizard + returns list
//   8. Reports   — preset selector + 4 report cards (sales/profit/inventory/customer)
//   9. Suppliers — 2-tab layout (suppliers + purchases) + new purchase dialog
//  10. AI Assistant — chat with kirana-ai-ordering orchestrator
//  11. Discovery — store directory form + live preview
//
// Design rules followed:
//   - Mobile-first responsive (grid-cols-2 lg:grid-cols-4, flex-wrap, min-w-[160px])
//   - shadcn/ui components only (Card, Button, Input, Badge, Dialog, Table, Tabs,
//     Progress, Switch, Select, Textarea, Label)
//   - Lucide icons
//   - Indian context: ₹ pricing via formatINR, Indian product/city names, festivals
//   - NO indigo/blue — uses the brand palette (deep forest green) + amber/red/green
//     status chips consistent with restaurant-tab / medical-tab
//   - Single default export `KiranaTab({ me, onRefresh })` with internal sub-views
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState, useRef, useCallback, useMemo } from "react"
import {
  Home, Package, ShoppingCart, ScanLine, FileText, Users, Undo2, BarChart3,
  Truck, Bot, MapPin, Plus, Minus, Search, Pencil, Trash2, RefreshCw, Loader2,
  CheckCircle2, XCircle, AlertCircle, IndianRupee, QrCode, Printer, Sparkles,
  Camera, Upload, Clock, Phone, MapPinned, Eye, Copy, ChevronRight, ChevronLeft,
  Cloud, Sun, CloudRain, CloudSun, Calendar, X, Send, MessageSquare, Tag,
  TrendingUp, TrendingDown, Package2, CreditCard, Wallet, ArrowRight,
  ScanBarcode, ShieldCheck, Star, Navigation, Settings2, Save, FileCheck2,
  ChevronDown, Filter,
  // gap-fix imports (Task 6-gap-fix-frontend)
  Percent, Banknote, Building2, Receipt, ScrollText, ArrowDownLeft, ArrowUpRight,
  ArrowLeftRight, History, ShieldAlert, PieChart, CalendarClock, Vault,
  PiggyBank, Landmark, BadgePercent, Gift, Layers, FilePlus,
  // delivery imports (Porter live tracking)
  Bike, ExternalLink,
} from "lucide-react"
import { useScanner } from "@/hooks/use-scanner"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Progress } from "@/components/ui/progress"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { formatINR, validateUpiVpa } from "@/lib/kirana-upi"
import { StatCard } from "./stat-card"
import { KiranaCheckoutView } from "./kirana-checkout-view"
import { useTenantDeliveries } from "@/hooks/use-delivery-socket"
import { LiveDeliveryMap } from "@/components/maps/live-delivery-map"
import { CustomerLiveTracker } from "@/components/delivery/customer-live-tracker"

// ─── Types ──────────────────────────────────────────────────────────────────

interface Product {
  id: string
  name: string
  brand?: string | null
  category: string
  quantityInStock: number
  unitPrice: number
  mrp?: number | null
  costPrice?: number | null
  gstRate?: number | null
  hsnCode?: string | null
  barcode?: string | null
  barcodeType?: string | null
  expiryDate?: string | null
  lowStockThreshold: number
  reorderLevel: number
  unitOfMeasure: string
  packSize?: string | null
  source: string
  isActive: boolean
  marginPercent?: number
  tags?: string[] | null
}

interface Sale {
  id: string
  invoiceNumber: string | null
  customerName: string | null
  customerPhone?: string | null
  items?: any[]
  totalAmount: number
  paymentMode: string
  paymentStatus: string
  createdAt: string
}

interface Briefing {
  briefingText: string
  weatherText: string | null
  weatherTempC: number | null
  festival: string | null
  lowStockCount: number
  yesterdaySales: number
  yesterdayOrders: number
  language: string
}

interface Dashboard {
  todayRevenue: number
  todayOrders: number
  lowStockCount: number
  totalInventoryValue: number
  totalProducts: number
  totalCustomers: number
  recentSales: Sale[]
  lowStockItems: Product[]
}

interface BillScan {
  id: string
  supplier: string | null
  invoiceNumber: string | null
  invoiceDate?: string | null
  detectedLanguage?: string | null
  extractedItems: string
  subtotal: number
  taxAmount: number
  grandTotal: number
  confidence: string
  status: string
  errorMessage?: string | null
  indexedProductIds?: string | null
  createdAt: string
}

interface Customer {
  id: string
  name: string | null
  phone: string | null
  email?: string | null
  city?: string | null
  segment?: string
  loyaltyTier?: string | null
  khaataBalance?: number
  totalSpent?: number
  totalOrders?: number
  lifetimeValue?: number
  lastVisitAt?: string | null
  isOptedIn?: boolean
}

interface LedgerEntry {
  id: string
  type: string
  amount: number
  balanceBefore: number
  balanceAfter: number
  paymentMethod: string | null
  description: string | null
  createdAt: string
}

interface ReturnRecord {
  id: string
  returnCode: string | null
  invoiceNumber: string | null
  returnDate: string
  returnType: string
  refundMethod: string
  actualRefundMethod?: string | null
  totalReturnAmount: number
  status: string
  customerName?: string | null
  items?: string
}

interface Supplier {
  id: string
  supplierCode?: string | null
  businessName: string
  contactPersonName?: string | null
  contactNo?: string | null
  email?: string | null
  gstNo?: string | null
  city?: string | null
  outstandingBalance: number
  advanceBalance: number
  totalPurchases: number
  status: string
}

interface PurchaseRecord {
  id: string
  purchaseCode: string | null
  supplierName: string | null
  purchaseDate: string
  items?: string
  totalAmount: number
  paidAmount: number
  paymentMode: string
  paymentStatus: string
  status: string
}

interface StoreDirectory {
  id?: string
  name: string
  description?: string | null
  phone?: string | null
  address?: string | null
  city?: string | null
  latitude?: number | null
  longitude?: number | null
  upiVpa?: string | null
  upiName?: string | null
  isDiscoverable: boolean
  isActive?: boolean
}

interface ChatMessage {
  role: "user" | "assistant"
  content: string
  toolCalls?: string[]
  invoiceNumber?: string
  cartId?: string
}

// ─── Gap-fix types (Task 6-gap-fix-frontend) ────────────────────────────────

interface Promotion {
  id: string
  name: string
  description?: string | null
  type: "buyxgety" | "percent" | "fixed"
  scope: "product" | "category" | "all"
  productBarcode?: string | null
  category?: string | null
  requiredQty?: number | null
  freeQty?: number | null
  discountPercent?: number | null
  discountAmount?: number | null
  startDate: string
  endDate?: string | null
  isActive: boolean
  createdAt: string
}

interface PromotionApplied {
  promotionId: string
  name: string
  type: string
  amountSaved: number
}

interface ExpenseCategory {
  id: string
  name: string
  description?: string | null
}

interface Expense {
  id: string
  amount: number
  description: string
  categoryId?: string | null
  category?: ExpenseCategory | null
  paymentMode: string
  bankAccountId?: string | null
  referenceNumber?: string | null
  expenseDate: string
  status: string
  notes?: string | null
  createdBy?: string | null
  createdAt: string
}

interface ExpenseSummary {
  totalExpenses: number
  count: number
  byCategory: Array<{ categoryId: string | null; categoryName: string; total: number; count: number }>
  byPaymentMode: Array<{ paymentMode: string; total: number; count: number }>
}

interface BankAccount {
  id: string
  bankName: string
  accountNumber: string
  accountType: string
  branch?: string | null
  ifsc?: string | null
  openingBalance: number
  currentBalance: number
  isActive: boolean
  createdAt: string
}

interface CashbankTransaction {
  id: string
  type: string  // "in" | "out" | "transfer"
  amount: number
  description?: string | null
  reference?: string | null
  fromAccountId?: string | null
  toAccountId?: string | null
  fromAccount?: BankAccount | null
  toAccount?: BankAccount | null
  createdAt: string
}

interface CashBalance {
  cashBalance: number
  bankBalance: number
  totalLiquidity: number
}

interface SupplierBill {
  id: string
  billNo: string
  supplierId?: string | null
  supplier?: { businessName: string } | null
  supplierName?: string | null
  supplierInvoiceNo?: string | null
  billDate: string
  dueDate?: string | null
  subtotal: number
  totalCGST: number
  totalSGST: number
  totalIGST: number
  totalTax: number
  billDiscount: number
  shippingCharges: number
  roundOff: number
  totalAmount: number
  paidAmount: number
  outstandingAmount: number
  paymentStatus: string
  approvalStatus?: string
  notes?: string | null
  createdBy?: string | null
  createdAt: string
}

interface BillAgingBucket {
  bucket: string
  count: number
  totalOutstanding: number
  bills: SupplierBill[]
}

interface AuditLogEntry {
  id: string
  action: string
  entityType: string
  entityId?: string | null
  userId?: string | null
  beforeSnapshot?: string | null
  afterSnapshot?: string | null
  ipAddress?: string | null
  metadata?: string | null
  previousHash?: string | null
  hash?: string | null
  createdAt: string
}

interface AuditVerifyResult {
  isIntact: boolean
  totalRows: number
  brokenLinks: Array<{ id: string; reason: string }>
}

// ─── Constants ──────────────────────────────────────────────────────────────

const KIRANA_CATEGORIES = [
  "Groceries", "Dairy", "Snacks", "Beverages", "Personal Care",
  "Cleaning", "Spices", "Pulses", "Grains", "Oils", "Bakery",
  "Frozen Foods", "Stationery", "Household", "Baby Care", "Other",
] as const

const PAYMENT_MODES = [
  { value: "cash", label: "Cash", icon: IndianRupee },
  { value: "upi", label: "UPI", icon: QrCode },
  { value: "khaata", label: "Khaata", icon: Wallet },
] as const

const INDIAN_CITIES = [
  "Mumbai", "Delhi", "Bengaluru", "Hyderabad", "Chennai", "Kolkata",
  "Pune", "Ahmedabad", "Jaipur", "Lucknow", "Kanpur", "Nagpur",
  "Surat", "Indore", "Bhopal", "Patna", "Vadodara", "Ghaziabad",
  "Ludhiana", "Agra", "Nashik", "Faridabad", "Meerut", "Rajkot",
  "Varanasi", "Srinagar", "Aurangabad", "Dhanbad", "Amritsar",
  "Allahabad", "Ranchi", "Howrah", "Coimbatore", "Jabalpur", "Gwalior",
  "Vijayawada", "Jodhpur", "Madurai", "Raipur", "Kota", "Guwahati",
  "Chandigarh", "Thiruvananthapuram", "Solapur", "Hubli", "Bareilly",
  "Mysuru", "Tiruchirappalli", "Tiruppur", "Salem",
]

const BARCODE_TYPES = ["EAN13", "EAN8", "UPC", "CODE128", "CODE39", "QR", "INTERNAL"] as const

const REPORT_PRESETS = [
  { value: "today", label: "Today" },
  { value: "this_week", label: "This Week" },
  { value: "this_month", label: "This Month" },
  { value: "this_quarter", label: "This Quarter" },
  { value: "financial_year", label: "Financial Year" },
] as const

const SUGGESTED_PROMPTS = [
  "Do you have Tata salt?",
  "Give me 2 Amul milk and 1 bread",
  "Show me biscuits under ₹50",
  "Add 5kg rice to my cart and deliver to MG Road, Bangalore",
  "Where is my order?",
]

const SUBVIEWS = [
  { id: "home", label: "Home", icon: Home },
  { id: "inventory", label: "Inventory", icon: Package },
  { id: "sell", label: "Sell (POS)", icon: ShoppingCart },
  { id: "scanner", label: "Scanner", icon: ScanLine },
  { id: "checkout", label: "Checkout & Bills", icon: Receipt },
  { id: "bills", label: "Bills", icon: FileText },
  { id: "customers", label: "Customers", icon: Users },
  { id: "returns", label: "Returns", icon: Undo2 },
  { id: "reports", label: "Reports", icon: BarChart3 },
  { id: "suppliers", label: "Suppliers", icon: Truck },
  { id: "promotions", label: "Promotions", icon: Percent },
  { id: "expenses", label: "Expenses", icon: Receipt },
  { id: "cashbank", label: "Cash & Bank", icon: Landmark },
  { id: "supplier-bills", label: "Supplier Bills", icon: FilePlus },
  { id: "deliveries", label: "Deliveries", icon: Bike },
  { id: "ai", label: "AI Assistant", icon: Bot },
  { id: "discovery", label: "Discovery", icon: MapPin },
] as const

type SubViewId = typeof SUBVIEWS[number]["id"]

// ─── Helpers ────────────────────────────────────────────────────────────────

function marginChip(margin: number | undefined): { label: string; color: string } {
  if (margin == null) return { label: "—", color: "bg-gray-100 text-gray-700" }
  if (margin >= 15) return { label: `${margin.toFixed(0)}%`, color: "bg-green-100 text-green-700" }
  if (margin >= 5) return { label: `${margin.toFixed(0)}%`, color: "bg-amber-100 text-amber-700" }
  return { label: `${margin.toFixed(0)}%`, color: "bg-red-100 text-red-700" }
}

function paymentModeBadge(mode: string): { label: string; color: string } {
  switch (mode) {
    case "cash": return { label: "Cash", color: "bg-green-100 text-green-700" }
    case "upi": return { label: "UPI", color: "bg-purple-100 text-purple-700" }
    case "khaata": return { label: "Khaata", color: "bg-amber-100 text-amber-700" }
    case "card": return { label: "Card", color: "bg-pink-100 text-pink-700" }
    case "bank_transfer": return { label: "Bank", color: "bg-gray-100 text-gray-700" }
    case "split": return { label: "Split", color: "bg-orange-100 text-orange-700" }
    default: return { label: mode, color: "bg-gray-100 text-gray-700" }
  }
}

function confidenceBadge(conf: string): { label: string; color: string } {
  switch (conf) {
    case "high": return { label: "High", color: "bg-green-100 text-green-700" }
    case "medium": return { label: "Medium", color: "bg-amber-100 text-amber-700" }
    case "low": return { label: "Low", color: "bg-red-100 text-red-700" }
    default: return { label: conf || "?", color: "bg-gray-100 text-gray-700" }
  }
}

function billStatusBadge(s: string): { label: string; color: string } {
  switch (s) {
    case "processing": return { label: "Processing", color: "bg-amber-100 text-amber-700" }
    case "indexed": return { label: "Indexed", color: "bg-green-100 text-green-700" }
    case "needs_review": return { label: "Needs Review", color: "bg-orange-100 text-orange-700" }
    case "failed": return { label: "Failed", color: "bg-red-100 text-red-700" }
    default: return { label: s, color: "bg-gray-100 text-gray-700" }
  }
}

function loyaltyTierBadge(tier: string | null | undefined): { label: string; color: string } | null {
  if (!tier) return null
  switch (tier) {
    case "bronze": return { label: "Bronze", color: "bg-amber-100 text-amber-800" }
    case "silver": return { label: "Silver", color: "bg-gray-200 text-gray-700" }
    case "gold": return { label: "Gold", color: "bg-yellow-100 text-yellow-700" }
    case "platinum": return { label: "Platinum", color: "bg-purple-100 text-purple-700" }
    default: return { label: tier, color: "bg-gray-100 text-gray-700" }
  }
}

function relativeTime(iso: string): string {
  const date = new Date(iso)
  const diff = Date.now() - date.getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return "just now"
  if (min < 60) return `${min}m ago`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days === 1) return "yesterday"
  if (days < 7) return `${days}d ago`
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })
}

function weatherIcon(text?: string | null) {
  if (!text) return Cloud
  const t = text.toLowerCase()
  if (t.includes("rain") || t.includes("drizzle")) return CloudRain
  if (t.includes("cloud") || t.includes("overcast")) return Cloud
  if (t.includes("clear") || t.includes("sun")) return Sun
  return CloudSun
}

// ─── Main Tab ───────────────────────────────────────────────────────────────

export function KiranaTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [subview, setSubview] = useState<SubViewId>("home")

  return (
    <div className="space-y-4">
      {/* Header card */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Kirana Ops — Super POS + BizzAI</div>
              <div className="text-sm text-muted-foreground">
                Inventory, billing, khaata, AI ordering & store discovery for {me.tenant.name}
              </div>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={onRefresh}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
          </Button>
        </CardContent>
      </Card>

      {/* Sub-view tab strip — horizontally scrollable on mobile */}
      <div className="flex gap-2 overflow-x-auto pb-1 scroll-thin">
        {SUBVIEWS.map((v) => {
          const Icon = v.icon
          const active = subview === v.id
          return (
            <button
              key={v.id}
              onClick={() => setSubview(v.id)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors min-w-[120px] justify-center",
                active
                  ? "bg-brand text-brand-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">{v.label}</span>
              <span className="sm:hidden">{v.label.split(" ")[0]}</span>
            </button>
          )
        })}
      </div>

      {/* Sub-view body */}
      {subview === "home" && <KiranaHomeView me={me} onRefresh={onRefresh} />}
      {subview === "inventory" && <KiranaInventoryView me={me} onRefresh={onRefresh} />}
      {subview === "sell" && <KiranaSellView me={me} onRefresh={onRefresh} />}
      {subview === "scanner" && <KiranaScannerView me={me} onRefresh={onRefresh} />}
      {subview === "checkout" && <KiranaCheckoutView me={me} onRefresh={onRefresh} />}
      {subview === "bills" && <KiranaBillsView me={me} onRefresh={onRefresh} />}
      {subview === "customers" && <KiranaCustomersView me={me} onRefresh={onRefresh} />}
      {subview === "returns" && <KiranaReturnsView me={me} onRefresh={onRefresh} />}
      {subview === "reports" && <KiranaReportsView me={me} onRefresh={onRefresh} />}
      {subview === "suppliers" && <KiranaSuppliersView me={me} onRefresh={onRefresh} />}
      {subview === "promotions" && <KiranaPromotionsView me={me} onRefresh={onRefresh} />}
      {subview === "expenses" && <KiranaExpensesView me={me} onRefresh={onRefresh} />}
      {subview === "cashbank" && <KiranaCashBankView me={me} onRefresh={onRefresh} />}
      {subview === "supplier-bills" && <KiranaSupplierBillsView me={me} onRefresh={onRefresh} />}
      {subview === "deliveries" && <KiranaDeliveriesView me={me} onRefresh={onRefresh} />}
      {subview === "ai" && <KiranaAIAssistantView me={me} onRefresh={onRefresh} />}
      {subview === "discovery" && <KiranaDiscoveryView me={me} onRefresh={onRefresh} />}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 1: HOME
// ═══════════════════════════════════════════════════════════════════════════

function KiranaHomeView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [briefing, setBriefing] = useState<Briefing | null>(null)
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshingBriefing, setRefreshingBriefing] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<{ briefing: Briefing }>("/api/v1/kirana/briefing").catch(() => null),
      api.get<Dashboard>("/api/v1/kirana/dashboard").catch(() => null),
    ]).then(([b, d]) => {
      if (b?.briefing) setBriefing(b.briefing)
      if (d) setDashboard(d)
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleRefreshBriefing = async () => {
    setRefreshingBriefing(true)
    try {
      const r = await api.post<{ briefing: Briefing }>("/api/v1/kirana/briefing", {})
      if (r?.briefing) {
        setBriefing(r.briefing)
        toast.success("Briefing refreshed")
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to refresh briefing")
    } finally {
      setRefreshingBriefing(false)
    }
  }

  if (loading) return <LoadingBlock label="Loading dashboard…" />

  const WeatherIcon = weatherIcon(briefing?.weatherText)

  return (
    <div className="space-y-4">
      {/* Daily AI Briefing */}
      <Card className="border-brand/30">
        <CardHeader className="pb-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-brand text-brand-foreground">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <CardTitle className="text-base">Today&apos;s AI Briefing</CardTitle>
                <div className="text-xs text-muted-foreground">
                  {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
                </div>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={handleRefreshBriefing} disabled={refreshingBriefing}>
              {refreshingBriefing ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1" />}
              Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* Context badges */}
          <div className="flex gap-2 flex-wrap">
            {briefing?.weatherText && (
              <Badge variant="outline" className="bg-blue-50 border-blue-200 text-blue-700">
                <WeatherIcon className="w-3 h-3 mr-1" />
                {briefing.weatherText}{briefing.weatherTempC != null ? ` · ${Math.round(briefing.weatherTempC)}°C` : ""}
              </Badge>
            )}
            {briefing?.festival && (
              <Badge variant="outline" className="bg-purple-50 border-purple-200 text-purple-700">
                <Sparkles className="w-3 h-3 mr-1" /> {briefing.festival}
              </Badge>
            )}
            {(briefing?.lowStockCount ?? 0) > 0 && (
              <Badge variant="outline" className="bg-amber-50 border-amber-200 text-amber-700">
                <AlertCircle className="w-3 h-3 mr-1" /> {briefing?.lowStockCount} low stock
              </Badge>
            )}
            {briefing && (
              <Badge variant="outline" className="bg-gray-50 border-gray-200 text-gray-700">
                Yesterday: {formatINR(briefing.yesterdaySales)} · {briefing.yesterdayOrders} orders
              </Badge>
            )}
          </div>

          {/* Briefing text */}
          {briefing?.briefingText ? (
            <div className="text-sm leading-relaxed bg-muted/40 rounded-lg p-3 whitespace-pre-line">
              {briefing.briefingText}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground bg-muted/40 rounded-lg p-3">
              No briefing yet. Click <RefreshCw className="w-3 h-3 inline" /> Refresh to generate one.
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4 stat tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Today's Revenue"
          value={formatINR(dashboard?.todayRevenue ?? 0)}
          icon={IndianRupee}
          accent
        />
        <StatCard
          label="Today's Orders"
          value={dashboard?.todayOrders ?? 0}
          icon={ShoppingCart}
        />
        <StatCard
          label="Low-Stock Items"
          value={dashboard?.lowStockCount ?? 0}
          icon={AlertCircle}
        />
        <StatCard
          label="Inventory Value"
          value={formatINR(dashboard?.totalInventoryValue ?? 0)}
          icon={Package}
        />
      </div>

      {/* Quick actions */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Quick Actions</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Button variant="outline" className="h-auto py-4 flex-col" onClick={() => onRefresh()}>
            <ScanLine className="w-5 h-5 mb-1.5 text-brand" />
            <span className="text-xs">Scan Bill</span>
          </Button>
          <Button variant="outline" className="h-auto py-4 flex-col" onClick={() => onRefresh()}>
            <ShoppingCart className="w-5 h-5 mb-1.5 text-brand" />
            <span className="text-xs">Make a Sale</span>
          </Button>
          <Button variant="outline" className="h-auto py-4 flex-col" onClick={() => onRefresh()}>
            <Package className="w-5 h-5 mb-1.5 text-brand" />
            <span className="text-xs">Add Product</span>
          </Button>
          <Button variant="outline" className="h-auto py-4 flex-col" onClick={() => onRefresh()}>
            <Bot className="w-5 h-5 mb-1.5 text-brand" />
            <span className="text-xs">AI Assistant</span>
          </Button>
        </CardContent>
      </Card>

      {/* Recent Sales */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Recent Sales</CardTitle>
        </CardHeader>
        <CardContent>
          {dashboard?.recentSales && dashboard.recentSales.length > 0 ? (
            <div className="space-y-2 max-h-96 overflow-y-auto scroll-thin">
              {dashboard.recentSales.slice(0, 5).map((s) => {
                const pm = paymentModeBadge(s.paymentMode)
                return (
                  <div key={s.id} className="flex items-center justify-between p-3 rounded-lg border bg-card hover:bg-accent/50 transition-colors">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{s.invoiceNumber || "—"}</span>
                        <Badge className={cn("text-[10px]", pm.color)}>{pm.label}</Badge>
                        <Badge variant="outline" className={cn(
                          "text-[10px]",
                          s.paymentStatus === "paid" ? "bg-green-50 text-green-700" :
                            s.paymentStatus === "unpaid" ? "bg-red-50 text-red-700" :
                              "bg-amber-50 text-amber-700"
                        )}>{s.paymentStatus}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {s.customerName || "Walk-in"} · {relativeTime(s.createdAt)}
                      </div>
                    </div>
                    <div className="font-semibold text-sm shrink-0">{formatINR(s.totalAmount)}</div>
                  </div>
                )
              })}
            </div>
          ) : (
            <EmptyState
              icon={ShoppingCart}
              title="No sales yet today"
              subtitle="Make your first sale of the day from the Sell tab."
            />
          )}
        </CardContent>
      </Card>

      {/* Low-stock preview */}
      {dashboard && dashboard.lowStockItems && dashboard.lowStockItems.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600" />
              Low Stock Alert
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
              {dashboard.lowStockItems.slice(0, 8).map((p) => (
                <div key={p.id} className="flex items-center justify-between p-2 rounded border bg-amber-50/40">
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{p.name}</div>
                    <div className="text-xs text-muted-foreground">{p.brand || "No brand"} · {p.category}</div>
                  </div>
                  <Badge className="bg-amber-100 text-amber-700 text-xs">
                    {p.quantityInStock} {p.unitOfMeasure}
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 2: INVENTORY
// ═══════════════════════════════════════════════════════════════════════════

function KiranaInventoryView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState<string>("all")
  const [lowStockOnly, setLowStockOnly] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [showLabels, setShowLabels] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams({ limit: "200" })
    if (search) params.set("search", search)
    if (category !== "all") params.set("category", category)
    if (lowStockOnly) params.set("lowStock", "true")
    api.get<{products: Product[]} | Product[]>(`/api/v1/kirana/products?${params.toString()}`)
      .then((data: any) => setProducts(Array.isArray(data) ? data : (data?.products || [])))
      .catch(() => toast.error("Failed to load products"))
      .finally(() => setLoading(false))
  }, [search, category, lowStockOnly])

  useEffect(() => { load() }, [load])

  const handleStockAdjust = async (p: Product, delta: number) => {
    // Use the audited adjust-stock endpoint (SuperPOS gap #18).
    // The previous PUT /kirana/products/[id] approach silently overwrote
    // quantityInStock and bypassed the StockMovement audit trail — making
    // reconcileInventory() report phantom discrepancies.
    try {
      await api.post(`/api/v1/kirana/products/${p.id}/adjust-stock`, {
        delta,
        type: "ADJUSTMENT",
        reason: "Manual stock adjust",
      })
      toast.success(`${p.name}: stock ${delta > 0 ? "+" : ""}${delta}`)
      load()
    } catch (e: any) {
      toast.error(e.message || "Failed to adjust stock")
    }
  }

  const handleDelete = async (p: Product) => {
    if (!confirm(`Delete ${p.name}? This cannot be undone.`)) return
    try {
      // Soft-delete by setting isActive=false
      await api.put(`/api/v1/kirana/products/${p.id}`, { isActive: false })
      toast.success(`${p.name} archived`)
      load()
    } catch (e: any) {
      toast.error(e.message || "Failed to archive product")
    }
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[200px]">
              <Label className="text-xs">Search</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder="Search by name / brand / barcode…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8"
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-[160px]"><SelectValue placeholder="All categories" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {KIRANA_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 h-9 px-3 border rounded-md">
              <Switch checked={lowStockOnly} onCheckedChange={setLowStockOnly} id="lowstock" />
              <Label htmlFor="lowstock" className="text-xs cursor-pointer">Low stock only</Label>
            </div>
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowLabels(true)}>
              <Printer className="w-3.5 h-3.5 mr-1" /> Print Labels
            </Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditing(null); setShowAdd(true) }}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Product
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Stats line */}
      <div className="text-sm text-muted-foreground">
        {products.length} product{products.length === 1 ? "" : "s"}
        {products.filter(p => p.quantityInStock <= p.reorderLevel).length > 0 && (
          <span className="text-amber-600 ml-2">
            · {products.filter(p => p.quantityInStock <= p.reorderLevel).length} low stock
          </span>
        )}
      </div>

      {/* Products table (desktop) / cards (mobile) */}
      {loading ? (
        <LoadingBlock label="Loading products…" />
      ) : products.length === 0 ? (
        <EmptyState icon={Package} title="No products found" subtitle="Add your first product or adjust filters." />
      ) : (
        <>
          {/* Desktop table */}
          <Card className="hidden md:block">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead className="text-right">Sell ₹</TableHead>
                    <TableHead className="text-right">MRP</TableHead>
                    <TableHead className="text-center">Margin</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead className="text-center">Quick ±Stock</TableHead>
                    <TableHead className="text-center">Edit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {products.map((p) => {
                    const m = marginChip(p.marginPercent)
                    const isLow = p.quantityInStock <= p.reorderLevel
                    const tags = Array.isArray(p.tags) ? p.tags.slice(0, 4) : []
                    return (
                      <TableRow key={p.id}>
                        <TableCell>
                          <div className="font-medium text-sm">{p.name}</div>
                          {p.brand && <div className="text-xs text-muted-foreground">{p.brand}</div>}
                          {tags.length > 0 && (
                            <div className="flex flex-wrap gap-0.5 mt-1">
                              {tags.map((t, i) => (
                                <Badge key={`${t}-${i}`} variant="outline" className="text-[9px] bg-brand/5 text-brand border-brand/20">
                                  <Tag className="w-2.5 h-2.5 mr-0.5" />{t}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{p.category}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <span className={cn("font-medium", isLow && "text-amber-600")}>
                            {p.quantityInStock} {p.unitOfMeasure}
                          </span>
                          {isLow && <AlertCircle className="w-3 h-3 text-amber-600 inline ml-1" />}
                        </TableCell>
                        <TableCell className="text-right text-sm font-medium">{formatINR(p.unitPrice)}</TableCell>
                        <TableCell className="text-right text-sm text-muted-foreground">
                          {p.mrp ? formatINR(p.mrp) : "—"}
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge className={cn("text-[10px]", m.color)}>{m.label}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn(
                            "text-[10px]",
                            p.source === "bill_scan" ? "bg-purple-50 text-purple-700" : "bg-gray-50 text-gray-700"
                          )}>
                            {p.source === "bill_scan" ? "Bill Scan" : "Manual"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-0.5 justify-center">
                            {[-10, -5, -1, 1, 5, 10].map((d) => (
                              <button
                                key={d}
                                onClick={() => handleStockAdjust(p, d)}
                                className={cn(
                                  "w-7 h-7 rounded text-xs font-medium border transition-colors",
                                  d < 0
                                    ? "bg-red-50 text-red-700 border-red-200 hover:bg-red-100"
                                    : "bg-green-50 text-green-700 border-green-200 hover:bg-green-100"
                                )}
                                title={`${d > 0 ? "Add" : "Subtract"} ${Math.abs(d)}`}
                              >
                                {d > 0 ? `+${d}` : d}
                              </button>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => { setEditing(p); setShowAdd(true) }}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Mobile cards */}
          <div className="md:hidden space-y-2">
            {products.map((p) => {
              const m = marginChip(p.marginPercent)
              const isLow = p.quantityInStock <= p.reorderLevel
              const tags = Array.isArray(p.tags) ? p.tags.slice(0, 3) : []
              return (
                <Card key={p.id}>
                  <CardContent className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-sm">{p.name}</div>
                        {p.brand && <div className="text-xs text-muted-foreground">{p.brand}</div>}
                        <div className="flex items-center gap-1 mt-1 flex-wrap">
                          <Badge variant="outline" className="text-[10px]">{p.category}</Badge>
                          <Badge className={cn("text-[10px]", m.color)}>{m.label}</Badge>
                          {tags.map((t, i) => (
                            <Badge key={`${t}-${i}`} variant="outline" className="text-[9px] bg-brand/5 text-brand border-brand/20">
                              <Tag className="w-2.5 h-2.5 mr-0.5" />{t}
                            </Badge>
                          ))}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold text-sm">{formatINR(p.unitPrice)}</div>
                        {p.mrp && <div className="text-xs text-muted-foreground line-through">{formatINR(p.mrp)}</div>}
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className={cn("text-xs", isLow && "text-amber-600 font-medium")}>
                        Stock: {p.quantityInStock} {p.unitOfMeasure}
                        {isLow && " ⚠ low"}
                      </span>
                      <Button variant="ghost" size="sm" onClick={() => { setEditing(p); setShowAdd(true) }}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {[-10, -5, -1, 1, 5, 10].map((d) => (
                        <button
                          key={d}
                          onClick={() => handleStockAdjust(p, d)}
                          className={cn(
                            "flex-1 h-8 rounded text-xs font-medium border transition-colors",
                            d < 0
                              ? "bg-red-50 text-red-700 border-red-200"
                              : "bg-green-50 text-green-700 border-green-200"
                          )}
                        >
                          {d > 0 ? `+${d}` : d}
                        </button>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </>
      )}

      {/* Add/Edit product dialog */}
      {showAdd && (
        <ProductFormDialog
          open={showAdd}
          onOpenChange={setShowAdd}
          editing={editing}
          onSaved={() => { load(); onRefresh() }}
        />
      )}

      {/* Print labels dialog */}
      {showLabels && (
        <PrintLabelsDialog
          open={showLabels}
          onOpenChange={setShowLabels}
          products={products}
        />
      )}
    </div>
  )
}

function ProductFormDialog({
  open, onOpenChange, editing, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: Product | null
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [form, setForm] = useState({
    name: editing?.name || "",
    brand: editing?.brand || "",
    packSize: editing?.packSize || "",
    category: editing?.category || "Groceries",
    unitOfMeasure: editing?.unitOfMeasure || "piece",
    quantityInStock: editing?.quantityInStock?.toString() || "0",
    lowStockThreshold: editing?.lowStockThreshold?.toString() || "5",
    reorderLevel: editing?.reorderLevel?.toString() || "10",
    costPrice: editing?.costPrice?.toString() || "",
    unitPrice: editing?.unitPrice?.toString() || "",
    mrp: editing?.mrp?.toString() || "",
    gstRate: editing?.gstRate?.toString() || "0",
    hsnCode: editing?.hsnCode || "",
    barcode: editing?.barcode || "",
    barcodeType: editing?.barcodeType || "EAN13",
    expiryDate: editing?.expiryDate ? editing.expiryDate.split("T")[0] : "",
    // comma-separated tags string; converted to string[] on save.
    tags: Array.isArray(editing?.tags) ? editing!.tags!.join(", ") : "",
  })

  useEffect(() => {
    // Reset form when editing target changes
    setForm({
      name: editing?.name || "",
      brand: editing?.brand || "",
      packSize: editing?.packSize || "",
      category: editing?.category || "Groceries",
      unitOfMeasure: editing?.unitOfMeasure || "piece",
      quantityInStock: editing?.quantityInStock?.toString() || "0",
      lowStockThreshold: editing?.lowStockThreshold?.toString() || "5",
      reorderLevel: editing?.reorderLevel?.toString() || "10",
      costPrice: editing?.costPrice?.toString() || "",
      unitPrice: editing?.unitPrice?.toString() || "",
      mrp: editing?.mrp?.toString() || "",
      gstRate: editing?.gstRate?.toString() || "0",
      hsnCode: editing?.hsnCode || "",
      barcode: editing?.barcode || "",
      barcodeType: editing?.barcodeType || "EAN13",
      expiryDate: editing?.expiryDate ? editing.expiryDate.split("T")[0] : "",
      tags: Array.isArray(editing?.tags) ? editing!.tags!.join(", ") : "",
    })
  }, [editing, open])

  const handleGenerateBarcode = async () => {
    if (!editing && !form.name) {
      toast.error("Enter product name first, then save before generating a barcode")
      return
    }
    setGenerating(true)
    try {
      // If editing existing product, call generate endpoint
      if (editing) {
        const updated = await api.post<{ product: Product }>(`/api/v1/kirana/barcode/generate`, {
          productId: editing.id,
          type: form.barcodeType,
        })
        if (updated?.product?.barcode) {
          setForm((f) => ({ ...f, barcode: updated.product.barcode! }))
          toast.success(`Generated barcode: ${updated.product.barcode}`)
        }
      } else {
        // For new product — just inform
        toast.info("Save the product first, then come back to generate a barcode")
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to generate barcode")
    } finally {
      setGenerating(false)
    }
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Product name is required")
      return
    }
    if (!form.unitPrice && !form.mrp) {
      toast.error("Either selling price or MRP is required")
      return
    }
    setSaving(true)
    try {
      const tagsArr = form.tags
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && t.length <= 40)
        .slice(0, 20)
      const payload = {
        name: form.name.trim(),
        brand: form.brand || null,
        packSize: form.packSize || null,
        category: form.category,
        unitOfMeasure: form.unitOfMeasure,
        quantityInStock: Number(form.quantityInStock) || 0,
        lowStockThreshold: Number(form.lowStockThreshold) || 5,
        reorderLevel: Number(form.reorderLevel) || 10,
        costPrice: form.costPrice ? Number(form.costPrice) : null,
        unitPrice: Number(form.unitPrice) || (form.mrp ? Number(form.mrp) : 0),
        mrp: form.mrp ? Number(form.mrp) : null,
        gstRate: Number(form.gstRate) || 0,
        hsnCode: form.hsnCode || null,
        barcode: form.barcode || null,
        barcodeType: form.barcodeType,
        expiryDate: form.expiryDate ? new Date(form.expiryDate).toISOString() : null,
        tags: tagsArr,
      }
      if (editing) {
        await api.put(`/api/v1/kirana/products/${editing.id}`, payload)
        toast.success(`${form.name} updated`)
      } else {
        await api.post(`/api/v1/kirana/products`, payload)
        toast.success(`${form.name} added to inventory`)
      }
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to save product")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Product" : "Add Product"}</DialogTitle>
          <DialogDescription>
            {editing ? `Update ${editing.name}` : "Add a new product to your kirana inventory"}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 py-2">
          <div className="col-span-2">
            <Label className="text-xs">Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Tata Salt 1kg" />
          </div>
          <div>
            <Label className="text-xs">Brand</Label>
            <Input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="Tata" />
          </div>
          <div>
            <Label className="text-xs">Pack Size</Label>
            <Input value={form.packSize} onChange={(e) => setForm({ ...form, packSize: e.target.value })} placeholder="1kg / 500g / 1L" />
          </div>
          <div>
            <Label className="text-xs">Category</Label>
            <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {KIRANA_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Unit of Measure</Label>
            <Select value={form.unitOfMeasure} onValueChange={(v) => setForm({ ...form, unitOfMeasure: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["piece", "kg", "litre", "dozen", "carton", "box", "pack", "gram", "ml", "metre"].map((u) => (
                  <SelectItem key={u} value={u}>{u}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Stock Qty</Label>
            <Input type="number" value={form.quantityInStock} onChange={(e) => setForm({ ...form, quantityInStock: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Low-Stock Threshold</Label>
            <Input type="number" value={form.lowStockThreshold} onChange={(e) => setForm({ ...form, lowStockThreshold: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Reorder Level</Label>
            <Input type="number" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Cost Price ₹</Label>
            <Input type="number" step="0.01" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} placeholder="Wholesale price" />
          </div>
          <div>
            <Label className="text-xs">Selling Price ₹ *</Label>
            <Input type="number" step="0.01" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: e.target.value })} placeholder="0.00" />
          </div>
          <div>
            <Label className="text-xs">MRP ₹</Label>
            <Input type="number" step="0.01" value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} placeholder="Maximum Retail Price" />
          </div>
          <div>
            <Label className="text-xs">GST Rate %</Label>
            <Select value={form.gstRate} onValueChange={(v) => setForm({ ...form, gstRate: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["0", "5", "12", "18", "28"].map((r) => <SelectItem key={r} value={r}>{r}%</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">HSN Code</Label>
            <Input value={form.hsnCode} onChange={(e) => setForm({ ...form, hsnCode: e.target.value })} placeholder="e.g. 2501" />
          </div>
          <div>
            <Label className="text-xs">Expiry Date</Label>
            <Input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Barcode Type</Label>
            <Select value={form.barcodeType} onValueChange={(v) => setForm({ ...form, barcodeType: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {BARCODE_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Tags (comma-separated — used for fast search)</Label>
            <Input
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
              placeholder="e.g. staples, amul, dairy, breakfast"
            />
            <p className="text-[10px] text-muted-foreground mt-1">
              Tags speed up in-store product search (e.g. typing a brand or use-case finds matching products).
            </p>
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Barcode</Label>
            <div className="flex gap-2">
              <Input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Scan or paste barcode" />
              <Button type="button" variant="outline" onClick={handleGenerateBarcode} disabled={generating || !editing}>
                {generating ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ScanBarcode className="w-3.5 h-3.5 mr-1" />}
                Generate
              </Button>
            </div>
            {!editing && <p className="text-[10px] text-muted-foreground mt-1">Save the product first, then use Generate to create a barcode.</p>}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            {editing ? "Save Changes" : "Add Product"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PrintLabelsDialog({
  open, onOpenChange, products,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  products: Product[]
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [labelSize, setLabelSize] = useState<"small" | "medium" | "large">("medium")

  const handlePrint = () => {
    if (selected.length === 0) {
      toast.error("Select at least one product to print labels")
      return
    }
    const picked = products.filter((p) => selected.includes(p.id))
    const sizeClass = labelSize === "small" ? "w-1.5in h-0.75in text-[8px]"
      : labelSize === "large" ? "w-3in h-1.5in text-sm"
        : "w-2in h-1in text-[10px]"
    const html = `<!DOCTYPE html><html><head><title>Labels</title>
      <style>
        @page { size: auto; margin: 5mm; }
        body { margin: 0; padding: 5mm; font-family: sans-serif; }
        .label { display: inline-block; border: 1px dashed #999; padding: 4px; margin: 2px; vertical-align: top; box-sizing: border-box; ${sizeClass} }
        .name { font-weight: 600; line-height: 1.2; margin-bottom: 2px; }
        .meta { color: #555; }
        .price { font-weight: 700; font-size: 1.3em; margin-top: 2px; }
        .barcode { font-family: monospace; letter-spacing: -1px; margin-top: 2px; }
        @media print { .no-print { display: none; } }
      </style></head>
      <body>
        <div class="no-print" style="margin-bottom: 10px;">
          <button onclick="window.print()" style="padding: 8px 16px; background: #145A32; color: white; border: none; border-radius: 6px; cursor: pointer;">Print ${selected.length} label${selected.length === 1 ? "" : "s"}</button>
        </div>
        ${picked.map((p) => `
          <div class="label">
            <div class="name">${p.name}${p.brand ? ` · ${p.brand}` : ""}</div>
            <div class="meta">${p.packSize || p.unitOfMeasure} · MRP ${p.mrp ? formatINR(p.mrp) : formatINR(p.unitPrice)}</div>
            <div class="price">${formatINR(p.unitPrice)}</div>
            ${p.barcode ? `<div class="barcode">${p.barcode}</div>` : ""}
          </div>
        `).join("")}
      </body></html>`
    const w = window.open("", "_blank", "width=800,height=600")
    if (!w) {
      toast.error("Pop-up blocked. Allow pop-ups to print labels.")
      return
    }
    w.document.write(html)
    w.document.close()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Print Product Labels</DialogTitle>
          <DialogDescription>Select products and label size. Click Print to open a printable page.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center gap-2">
            <Label className="text-xs">Label size:</Label>
            <Select value={labelSize} onValueChange={(v) => setLabelSize(v as any)}>
              <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="small">Small (1.5 × 0.75 in)</SelectItem>
                <SelectItem value="medium">Medium (2 × 1 in)</SelectItem>
                <SelectItem value="large">Large (3 × 1.5 in)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="border rounded-md max-h-96 overflow-y-auto scroll-thin">
            {products.length === 0 ? (
              <div className="p-4 text-sm text-muted-foreground text-center">No products to label.</div>
            ) : (
              <div className="divide-y">
                {products.map((p) => (
                  <label key={p.id} className="flex items-center gap-3 p-2 hover:bg-accent/50 cursor-pointer">
                    <Checkbox
                      checked={selected.includes(p.id)}
                      onCheckedChange={(v) => {
                        if (v) setSelected([...selected, p.id])
                        else setSelected(selected.filter((id) => id !== p.id))
                      }}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.brand || "No brand"} · {formatINR(p.unitPrice)} · Stock: {p.quantityInStock}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {selected.length} product{selected.length === 1 ? "" : "s"} selected
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={handlePrint} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            <Printer className="w-3.5 h-3.5 mr-1" /> Print {selected.length || ""} Label{selected.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 3: SELL (POS)
// ═══════════════════════════════════════════════════════════════════════════

interface CartLine {
  product: Product
  qty: number
  discount: number
}

function KiranaSellView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [products, setProducts] = useState<Product[]>([])
  const [search, setSearch] = useState("")
  const [cart, setCart] = useState<CartLine[]>([])
  const [showCart, setShowCart] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const barcodeInputRef = useRef<HTMLInputElement>(null)
  // Persistent externalId per cart-load. Reused across retries / double-clicks
  // so the backend can dedupe via OrderEvent.externalId (SuperPOS gap #5).
  const externalIdRef = useRef<string>(crypto.randomUUID())

  const load = useCallback(() => {
    api.get<{products: Product[]} | Product[]>(`/api/v1/kirana/products?limit=200&search=${encodeURIComponent(search)}`)
      .then((data: any) => setProducts(Array.isArray(data) ? data : (data?.products || [])))
      .catch(() => {})
  }, [search])

  // Fetch active promotions on mount so the cart can preview savings (SuperPOS gap #7).
  useEffect(() => {
    api.get<{ promotions: Promotion[] } | Promotion[]>(`/api/v1/kirana/promotions?activeOnly=true`)
      .then((data: any) => {
        if (Array.isArray(data)) setPromotions(data)
        else if (data?.promotions) setPromotions(data.promotions)
      })
      .catch(() => {})
  }, [])

  useEffect(() => { load() }, [load])

  // Focus barcode input on mount (still useful for manual-entry fallback).
  useEffect(() => {
    barcodeInputRef.current?.focus()
  }, [])

  // Look up a product by barcode via the existing barcode/lookup endpoint,
  // returning the Product (or null). Used by both the useScanner hook and the
  // manual-entry input.
  const lookupProduct = useCallback(async (code: string): Promise<Product | null> => {
    const trimmed = code.trim()
    if (!trimmed) return null
    try {
      const p = await api.get<Product>(`/api/v1/kirana/barcode/lookup?code=${encodeURIComponent(trimmed)}`)
      return p?.id ? p : null
    } catch {
      return null
    }
  }, [])

  // Window-level USB scanner hook (SuperPOS gap #4). Works even when focus is
  // on the cart dialog or a product tile — the previous inline `<input>`
  // listener lost scans the moment focus left the input.
  const { supported: scannerSupported } = useScanner((code) => {
    if (!code) return
    setScanning(true)
    lookupProduct(code).then((p) => {
      if (p) {
        addToCart(p)
        toast.success(`${p.name} added`)
      } else {
        toast.error(`Product not found: ${code}`)
      }
    }).finally(() => setScanning(false))
  })

  // Manual-entry fallback: keeps the visible input working for cashiers who
  // type a code by hand. (Most scans now arrive via useScanner.)
  const handleManualBarcode = async (code: string) => {
    if (!code.trim()) return
    setScanning(true)
    try {
      const p = await lookupProduct(code)
      if (p) {
        addToCart(p)
        toast.success(`${p.name} added`)
      } else {
        toast.error(`Product not found: ${code}`)
      }
    } finally {
      setScanning(false)
      if (barcodeInputRef.current) {
        barcodeInputRef.current.value = ""
        barcodeInputRef.current.focus()
      }
    }
  }

  const addToCart = (p: Product) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === p.id)
      if (existing) {
        return prev.map((c) => c.product.id === p.id ? { ...c, qty: c.qty + 1 } : c)
      }
      return [...prev, { product: p, qty: 1, discount: 0 }]
    })
  }

  const updateQty = (id: string, delta: number) => {
    setCart((prev) => prev.map((c) =>
      c.product.id === id ? { ...c, qty: Math.max(0, c.qty + delta) } : c
    ).filter((c) => c.qty > 0))
  }

  const updateDiscount = (id: string, discount: number) => {
    setCart((prev) => prev.map((c) =>
      c.product.id === id ? { ...c, discount: Math.max(0, discount) } : c
    ))
  }

  const removeFromCart = (id: string) => {
    setCart((prev) => prev.filter((c) => c.product.id !== id))
  }

  const cartTotal = cart.reduce((s, c) => s + (c.product.unitPrice * c.qty) - c.discount, 0)
  const cartCount = cart.reduce((s, c) => s + c.qty, 0)

  return (
    <div className="space-y-4 pb-24">
      {/* Barcode scanner input — manual-entry fallback.
          The useScanner hook captures scans at the window level even when
          focus is elsewhere (SuperPOS gap #4). The visible input remains for
          cashiers who want to type a code by hand. */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Label className="text-xs font-medium flex items-center gap-1">
              <ScanBarcode className="w-3.5 h-3.5" /> Barcode Scanner (USB / keyboard-emulation)
            </Label>
            {scannerSupported ? (
              <Badge className="text-[10px] bg-green-100 text-green-700">
                <span className="w-1.5 h-1.5 bg-green-500 rounded-full mr-1 animate-pulse" />
                Scanner: Active
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px] text-muted-foreground">Scanner: Off</Badge>
            )}
          </div>
          <div className="flex gap-2 mt-1">
            <Input
              ref={barcodeInputRef}
              placeholder="Type a barcode + Enter (or just scan anywhere — scanner hook is active)…"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const target = e.target as HTMLInputElement
                  handleManualBarcode(target.value)
                }
              }}
              className="text-base"
              disabled={scanning}
            />
            {scanning && <Loader2 className="w-4 h-4 animate-spin self-center" />}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">
            Scans are captured at the window level — focus anywhere, the scanner still works.
          </p>
        </CardContent>
      </Card>

      {/* Active promotions banner */}
      {promotions.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardContent className="p-3">
            <div className="flex items-start gap-2">
              <Percent className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-amber-800">
                  {promotions.length} active promotion{promotions.length === 1 ? "" : "s"} — savings apply automatically at checkout
                </div>
                <div className="flex flex-wrap gap-1 mt-1">
                  {promotions.slice(0, 5).map((p) => (
                    <Badge key={p.id} variant="outline" className="text-[10px] bg-white">
                      {p.name}
                      {p.type === "buyxgety" && ` (Buy ${p.requiredQty} Get ${p.freeQty} Free)`}
                      {p.type === "percent" && ` (${p.discountPercent}% off)`}
                      {p.type === "fixed" && ` (${formatINR(p.discountAmount || 0)} off)`}
                    </Badge>
                  ))}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Product grid */}
      <div className="flex items-center justify-between gap-2">
        <Input
          placeholder="Search products to add to cart…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-sm"
        />
        <span className="text-xs text-muted-foreground">{products.length} products</span>
      </div>

      {products.length === 0 ? (
        <EmptyState icon={Package} title="No products" subtitle="Add products first in the Inventory tab." />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          {products.slice(0, 60).map((p) => (
            <button
              key={p.id}
              onClick={() => addToCart(p)}
              disabled={p.quantityInStock <= 0}
              className={cn(
                "text-left p-3 rounded-lg border bg-card transition-all hover:shadow-md hover:border-brand/40 disabled:opacity-50 disabled:cursor-not-allowed",
                p.quantityInStock <= p.reorderLevel && p.quantityInStock > 0 && "border-amber-200"
              )}
            >
              <div className="flex items-start justify-between gap-1">
                <div className="font-medium text-xs leading-tight line-clamp-2">{p.name}</div>
                {p.quantityInStock <= 0 && <Badge className="text-[9px] bg-red-100 text-red-700">Out</Badge>}
                {p.quantityInStock > 0 && p.quantityInStock <= p.reorderLevel && (
                  <Badge className="text-[9px] bg-amber-100 text-amber-700">Low</Badge>
                )}
              </div>
              {p.brand && <div className="text-[10px] text-muted-foreground mt-0.5">{p.brand}</div>}
              <div className="flex items-center justify-between mt-1.5">
                <span className="font-bold text-sm text-brand">{formatINR(p.unitPrice)}</span>
                <span className="text-[10px] text-muted-foreground">{p.quantityInStock} {p.unitOfMeasure}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Floating cart button */}
      {cart.length > 0 && (
        <div className="fixed bottom-4 left-0 right-0 z-30 px-4 md:max-w-md md:left-auto md:right-6">
          <Button
            size="lg"
            className="w-full h-14 rounded-full shadow-lg bg-brand hover:bg-brand/90 text-brand-foreground"
            onClick={() => setShowCart(true)}
          >
            <ShoppingCart className="w-5 h-5 mr-2" />
            <span className="font-semibold">{cartCount} item{cartCount === 1 ? "" : "s"}</span>
            <span className="mx-2 opacity-50">·</span>
            <span className="font-bold">{formatINR(cartTotal)}</span>
            <ChevronRight className="w-5 h-5 ml-2" />
          </Button>
        </div>
      )}

      {/* Cart dialog */}
      {showCart && (
        <CartDialog
          open={showCart}
          onOpenChange={setShowCart}
          cart={cart}
          total={cartTotal}
          promotions={promotions}
          externalId={externalIdRef.current}
          onUpdateQty={updateQty}
          onUpdateDiscount={updateDiscount}
          onRemove={removeFromCart}
          onCheckoutDone={() => {
            setCart([])
            setShowCart(false)
            // Generate a fresh externalId for the next sale.
            externalIdRef.current = crypto.randomUUID()
            load()
            onRefresh()
            setTimeout(() => barcodeInputRef.current?.focus(), 100)
          }}
        />
      )}
    </div>
  )
}

function CartDialog({
  open, onOpenChange, cart, total, promotions, externalId,
  onUpdateQty, onUpdateDiscount, onRemove, onCheckoutDone,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  cart: CartLine[]
  total: number
  promotions: Promotion[]
  externalId: string
  onUpdateQty: (id: string, delta: number) => void
  onUpdateDiscount: (id: string, discount: number) => void
  onRemove: (id: string) => void
  onCheckoutDone: () => void
}) {
  const [paymentMode, setPaymentMode] = useState<"cash" | "upi" | "khaata">("cash")
  const [customerPhone, setCustomerPhone] = useState("")
  const [customerName, setCustomerName] = useState("")
  const [upiReference, setUpiReference] = useState("")
  const [paidAmount, setPaidAmount] = useState("")
  const [creditApplied, setCreditApplied] = useState("")
  const [generatingUpi, setGeneratingUpi] = useState(false)
  const [upiLink, setUpiLink] = useState<string | null>(null)
  const [qrValue, setQrValue] = useState<string | null>(null)
  const [completing, setCompleting] = useState(false)

  // ── Promotion preview (client-side) ────────────────────────────────────────
  // The backend (kirana-promotions.ts) computes the authoritative savings on
  // POST /kirana/sales. We replicate the simple cases here so the cashier can
  // see expected savings before clicking "Complete Sale". This is informational
  // only — the server's number wins.
  const promoPreview = useMemo(() => {
    const applied: PromotionApplied[] = []
    let savings = 0
    for (const promo of promotions) {
      if (!promo.isActive) continue
      const now = new Date()
      if (new Date(promo.startDate) > now) continue
      if (promo.endDate && new Date(promo.endDate) < now) continue
      for (const line of cart) {
        const matches =
          (promo.scope === "all") ||
          (promo.scope === "product" && promo.productBarcode && line.product.barcode === promo.productBarcode) ||
          (promo.scope === "category" && promo.category && line.product.category === promo.category)
        if (!matches) continue
        const lineTotal = line.product.unitPrice * line.qty - line.discount
        if (promo.type === "buyxgety" && promo.requiredQty && promo.freeQty) {
          const batches = Math.floor(line.qty / promo.requiredQty)
          if (batches > 0) {
            const freeUnits = batches * promo.freeQty
            const saved = freeUnits * line.product.unitPrice
            if (saved > 0) {
              applied.push({ promotionId: promo.id, name: promo.name, type: promo.type, amountSaved: saved })
              savings += saved
            }
          }
        } else if (promo.type === "percent" && promo.discountPercent) {
          const saved = (lineTotal * promo.discountPercent) / 100
          if (saved > 0) {
            applied.push({ promotionId: promo.id, name: promo.name, type: promo.type, amountSaved: saved })
            savings += saved
          }
        } else if (promo.type === "fixed" && promo.discountAmount) {
          const saved = Math.min(promo.discountAmount, lineTotal)
          if (saved > 0) {
            applied.push({ promotionId: promo.id, name: promo.name, type: promo.type, amountSaved: saved })
            savings += saved
          }
        }
      }
    }
    return { applied, savings }
  }, [cart, promotions])

  const payableAfterPromos = Math.max(0, total - promoPreview.savings)

  const handleGenerateUpi = async () => {
    if (total <= 0) {
      toast.error("Add items before generating UPI link")
      return
    }
    setGeneratingUpi(true)
    try {
      const r = await api.post<{ upiLink: string; qrValue: string; transactionId: string }>(`/api/v1/kirana/upi-link`, {
        amount: total,
        description: `Order ${new Date().toLocaleDateString("en-IN")}`,
      })
      setUpiLink(r.upiLink)
      setQrValue(r.qrValue)
      toast.success("UPI link generated — share with customer")
    } catch (e: any) {
      toast.error(e.message || "Failed to generate UPI link")
    } finally {
      setGeneratingUpi(false)
    }
  }

  const handleCopyUpi = () => {
    if (!upiLink) return
    navigator.clipboard.writeText(upiLink)
      .then(() => toast.success("UPI link copied"))
      .catch(() => toast.error("Couldn't copy"))
  }

  const handleComplete = async () => {
    if (cart.length === 0) {
      toast.error("Cart is empty")
      return
    }
    if (paymentMode === "upi" && !upiReference.trim()) {
      toast.error("Enter the UPI reference number from the customer")
      return
    }
    if (paymentMode === "khaata" && !customerPhone.trim()) {
      toast.error("Customer phone is required for Khaata credit")
      return
    }
    setCompleting(true)
    try {
      const payload: any = {
        items: cart.map((c) => ({ productId: c.product.id, quantity: c.qty })),
        paymentMode,
        customerPhone: customerPhone || undefined,
        customerName: customerName || undefined,
        // Idempotency key (SuperPOS gap #5). Stable across retries / double-
        // clicks within the same cart-load — server returns the same sale if
        // this externalId was already seen.
        externalId,
      }
      if (paymentMode === "upi") payload.upiReference = upiReference
      if (paidAmount) payload.paidAmount = Number(paidAmount)
      if (creditApplied) payload.creditApplied = Number(creditApplied)
      const r = await api.post<{ orderEvent: any; invoiceNumber: string; idempotentReplay?: boolean; promotionSavings?: number }>(`/api/v1/kirana/sales`, payload)
      if (r?.idempotentReplay) {
        toast.info(`Replay of sale ${r.invoiceNumber} (no duplicate created)`)
      } else {
        toast.success(`Sale recorded: ${r.invoiceNumber}`)
      }
      onCheckoutDone()
    } catch (e: any) {
      toast.error(e.message || "Failed to complete sale")
    } finally {
      setCompleting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4" /> Cart — {cart.length} line item{cart.length === 1 ? "" : "s"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2">
          {/* Cart items */}
          {cart.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-6">Cart is empty</div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto scroll-thin">
              {cart.map((c) => (
                <div key={c.product.id} className="flex items-center gap-2 p-2 border rounded-lg">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{c.product.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatINR(c.product.unitPrice)} × {c.qty}
                      {c.discount > 0 && ` − ${formatINR(c.discount)}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => onUpdateQty(c.product.id, -1)}>
                      <Minus className="w-3 h-3" />
                    </Button>
                    <span className="w-6 text-center text-sm font-medium">{c.qty}</span>
                    <Button variant="outline" size="icon" className="h-7 w-7" onClick={() => onUpdateQty(c.product.id, 1)}>
                      <Plus className="w-3 h-3" />
                    </Button>
                  </div>
                  <div className="w-20 text-right">
                    <Input
                      type="number"
                      placeholder="0"
                      value={c.discount || ""}
                      onChange={(e) => onUpdateDiscount(c.product.id, Number(e.target.value) || 0)}
                      className="h-7 text-xs"
                    />
                  </div>
                  <div className="w-20 text-right font-medium text-sm">
                    {formatINR(c.product.unitPrice * c.qty - c.discount)}
                  </div>
                  <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onRemove(c.product.id)}>
                    <X className="w-3.5 h-3.5 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Applied promotions + Total */}
          {promoPreview.applied.length > 0 && (
            <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-lg space-y-1.5">
              <div className="text-xs font-medium text-amber-800 flex items-center gap-1">
                <Percent className="w-3.5 h-3.5" /> Promotions Applied
              </div>
              <div className="space-y-1">
                {promoPreview.applied.map((p, i) => (
                  <div key={`${p.promotionId}-${i}`} className="flex items-center justify-between text-xs">
                    <span className="text-amber-900 truncate">
                      {p.name}
                      <Badge variant="outline" className="ml-1 text-[9px] bg-white">{p.type}</Badge>
                    </span>
                    <span className="text-green-700 font-medium shrink-0 ml-2">−{formatINR(p.amountSaved)}</span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-amber-200 text-xs">
                <span className="text-amber-900">Total Savings</span>
                <span className="text-green-700 font-bold">{formatINR(promoPreview.savings)}</span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between p-3 bg-brand/5 rounded-lg border border-brand/20">
            <div>
              <span className="font-medium block">Total Payable</span>
              {promoPreview.savings > 0 && (
                <span className="text-[10px] text-muted-foreground line-through">{formatINR(total)}</span>
              )}
            </div>
            <span className="text-xl font-bold text-brand">
              {formatINR(payableAfterPromos)}
              {promoPreview.savings > 0 && (
                <span className="ml-2 text-xs font-medium text-green-700 align-middle">
                  saved {formatINR(promoPreview.savings)}
                </span>
              )}
            </span>
          </div>

          {/* Payment mode */}
          <div>
            <Label className="text-xs mb-1.5 block">Payment Mode</Label>
            <div className="grid grid-cols-3 gap-2">
              {PAYMENT_MODES.map((m) => {
                const Icon = m.icon
                const active = paymentMode === m.value
                return (
                  <button
                    key={m.value}
                    onClick={() => setPaymentMode(m.value as any)}
                    className={cn(
                      "flex flex-col items-center gap-1 p-3 rounded-lg border transition-colors",
                      active ? "bg-brand text-brand-foreground border-brand" : "bg-card hover:bg-accent/50"
                    )}
                  >
                    <Icon className="w-4 h-4" />
                    <span className="text-xs font-medium">{m.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Customer info */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs">Customer Phone {paymentMode === "khaata" && "*"}</Label>
              <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="98765 43210" />
            </div>
            <div>
              <Label className="text-xs">Customer Name</Label>
              <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Walk-in customer" />
            </div>
          </div>

          {/* UPI flow */}
          {paymentMode === "upi" && (
            <div className="space-y-2 p-3 bg-purple-50/40 border border-purple-200 rounded-lg">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">UPI Payment — {formatINR(payableAfterPromos)}</span>
                <Button size="sm" variant="outline" onClick={handleGenerateUpi} disabled={generatingUpi}>
                  {generatingUpi ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <QrCode className="w-3 h-3 mr-1" />}
                  Generate UPI Link
                </Button>
              </div>
              {upiLink && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Input value={upiLink} readOnly className="text-xs font-mono" />
                    <Button size="sm" variant="outline" onClick={handleCopyUpi}>
                      <Copy className="w-3 h-3" />
                    </Button>
                  </div>
                  {qrValue && (
                    <div className="text-[11px] text-muted-foreground">
                      QR data: <code className="font-mono">{qrValue}</code>
                    </div>
                  )}
                </div>
              )}
              <div>
                <Label className="text-xs">UPI Reference (from customer) *</Label>
                <Input value={upiReference} onChange={(e) => setUpiReference(e.target.value)} placeholder="e.g. 123456789012" />
              </div>
            </div>
          )}

          {/* Khaata flow */}
          {paymentMode === "khaata" && (
            <div className="p-3 bg-amber-50/40 border border-amber-200 rounded-lg space-y-2">
              <div className="text-xs text-amber-800">
                Customer will owe {formatINR(payableAfterPromos)} on their khaata. Enter their phone above.
              </div>
              <div>
                <Label className="text-xs">Credit Applied (optional — for partial payments)</Label>
                <Input type="number" step="0.01" value={creditApplied} onChange={(e) => setCreditApplied(e.target.value)} placeholder="0.00" />
              </div>
            </div>
          )}

          {/* Cash flow — change */}
          {paymentMode === "cash" && (
            <div>
              <Label className="text-xs">Paid Amount (for change calculation)</Label>
              <Input type="number" step="0.01" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} placeholder={payableAfterPromos.toFixed(2)} />
              {paidAmount && Number(paidAmount) > payableAfterPromos && (
                <div className="text-xs text-green-700 mt-1">Change to return: {formatINR(Number(paidAmount) - payableAfterPromos)}</div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={() => onOpenChange(false)} className="w-full sm:w-auto">Cancel</Button>
          <Button onClick={handleComplete} disabled={completing} className="w-full sm:w-auto bg-brand hover:bg-brand/90 text-brand-foreground">
            {completing ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
            Complete Sale · {formatINR(payableAfterPromos)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 4: SCANNER (Bill Scan Upload)
// ═══════════════════════════════════════════════════════════════════════════

function KiranaScannerView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [result, setResult] = useState<BillScan | null>(null)
  const [editableItems, setEditableItems] = useState<any[]>([])
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleFile = (f: File | null) => {
    if (!f) return
    if (!f.type.startsWith("image/")) {
      toast.error("Please select an image file")
      return
    }
    setFile(f)
    setPreview(URL.createObjectURL(f))
    setResult(null)
    setEditableItems([])
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    const f = e.dataTransfer.files?.[0]
    if (f) handleFile(f)
  }

  const handleScan = async () => {
    if (!file) {
      toast.error("Select an image first")
      return
    }
    setScanning(true)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const r = await api.upload<BillScan>(`/api/v1/kirana/bill-scans`, fd)
      setResult(r)
      try {
        const items = JSON.parse(r.extractedItems || "[]")
        setEditableItems(Array.isArray(items) ? items : [])
      } catch {
        setEditableItems([])
      }
      toast.success(`Bill scanned — ${r.supplier || "Supplier"} · ${formatINR(r.grandTotal)}`)
    } catch (e: any) {
      toast.error(e.message || "Failed to scan bill")
    } finally {
      setScanning(false)
    }
  }

  const handleConfirm = async () => {
    if (!result) return
    try {
      await api.post(`/api/v1/kirana/bill-scans/${result.id}/confirm`, { items: editableItems })
      toast.success(`${editableItems.length} items added to inventory`)
      setResult(null)
      setFile(null)
      setPreview(null)
      setEditableItems([])
      onRefresh()
    } catch (e: any) {
      toast.error(e.message || "Failed to confirm bill")
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <ScanLine className="w-4 h-4 text-brand" /> Scan Supplier Bill
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Upload zone */}
          <div
            onDrop={handleDrop}
            onDragOver={(e) => e.preventDefault()}
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-brand/30 rounded-lg p-6 text-center cursor-pointer hover:bg-brand/5 transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0] || null)}
            />
            {preview ? (
              <div className="space-y-2">
                <img src={preview} alt="Bill preview" className="max-h-48 mx-auto rounded" />
                <div className="text-xs text-muted-foreground">{file?.name} — click to replace</div>
              </div>
            ) : (
              <div className="space-y-2">
                <Camera className="w-10 h-10 mx-auto text-brand/60" />
                <div className="text-sm font-medium">Drop a bill image here or click to upload</div>
                <div className="text-xs text-muted-foreground">PNG / JPG — supplier invoices, handwritten bills supported</div>
              </div>
            )}
          </div>

          <div className="flex gap-2">
            <Button onClick={handleScan} disabled={!file || scanning} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {scanning ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ScanLine className="w-3.5 h-3.5 mr-1" />}
              {scanning ? "Scanning…" : "Scan Bill"}
            </Button>
            {file && (
              <Button variant="outline" onClick={() => { setFile(null); setPreview(null); setResult(null); setEditableItems([]) }}>
                Clear
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Results */}
      {result && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle className="text-base">Extraction Result</CardTitle>
              <div className="flex items-center gap-1">
                <Badge className={cn("text-[10px]", confidenceBadge(result.confidence).color)}>
                  {confidenceBadge(result.confidence).label} confidence
                </Badge>
                {result.detectedLanguage && (
                  <Badge variant="outline" className="text-[10px]">{result.detectedLanguage.toUpperCase()}</Badge>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {/* Top metadata */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-sm">
              <div>
                <div className="text-xs text-muted-foreground">Supplier</div>
                <div className="font-medium">{result.supplier || "—"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Invoice #</div>
                <div className="font-medium">{result.invoiceNumber || "—"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Invoice Date</div>
                <div className="font-medium">{result.invoiceDate ? formatDate(result.invoiceDate) : "—"}</div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground">Grand Total</div>
                <div className="font-bold text-brand">{formatINR(result.grandTotal)}</div>
              </div>
            </div>

            {/* Editable items */}
            {editableItems.length > 0 ? (
              <div className="border rounded-md">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead>Unit</TableHead>
                      <TableHead className="text-right">Unit Price</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {editableItems.map((it, i) => (
                      <TableRow key={i}>
                        <TableCell>
                          <Input
                            value={it.name || ""}
                            onChange={(e) => setEditableItems(prev => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))}
                            className="h-7 text-xs"
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            value={it.quantity || 0}
                            onChange={(e) => setEditableItems(prev => prev.map((x, j) => j === i ? { ...x, quantity: Number(e.target.value) } : x))}
                            className="h-7 text-xs w-16 ml-auto"
                          />
                        </TableCell>
                        <TableCell>
                          <Input
                            value={it.unit || ""}
                            onChange={(e) => setEditableItems(prev => prev.map((x, j) => j === i ? { ...x, unit: e.target.value } : x))}
                            className="h-7 text-xs w-20"
                          />
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            step="0.01"
                            value={it.unit_price || 0}
                            onChange={(e) => setEditableItems(prev => prev.map((x, j) => j === i ? { ...x, unit_price: Number(e.target.value) } : x))}
                            className="h-7 text-xs w-20 ml-auto"
                          />
                        </TableCell>
                        <TableCell className="text-right text-sm font-medium">
                          {formatINR(it.total_price || (it.unit_price * it.quantity) || 0)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <div className="text-sm text-muted-foreground p-3 bg-muted/40 rounded">
                No items extracted. {result.errorMessage ? `Error: ${result.errorMessage}` : "Try a clearer image."}
              </div>
            )}

            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={() => { setResult(null); setFile(null); setPreview(null); setEditableItems([]) }}>
                Discard
              </Button>
              <Button onClick={handleConfirm} disabled={editableItems.length === 0} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                <FileCheck2 className="w-3.5 h-3.5 mr-1" /> Confirm &amp; Add to Inventory
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 5: BILLS (BillScan list)
// ═══════════════════════════════════════════════════════════════════════════

function KiranaBillsView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [bills, setBills] = useState<BillScan[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [selected, setSelected] = useState<BillScan | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams({ limit: "100" })
    if (statusFilter !== "all") params.set("status", statusFilter)
    api.get<BillScan[]>(`/api/v1/kirana/bill-scans?${params.toString()}`)
      .then(setBills)
      .catch(() => toast.error("Failed to load bills"))
      .finally(() => setLoading(false))
  }, [statusFilter])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 flex items-center gap-2 flex-wrap">
          <Filter className="w-4 h-4 text-muted-foreground" />
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="processing">Processing</SelectItem>
              <SelectItem value="indexed">Indexed</SelectItem>
              <SelectItem value="needs_review">Needs Review</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
          <div className="ml-auto text-sm text-muted-foreground">{bills.length} bills</div>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingBlock label="Loading bills…" />
      ) : bills.length === 0 ? (
        <EmptyState icon={FileText} title="No bills scanned yet" subtitle="Upload a supplier bill from the Scanner tab." />
      ) : (
        <div className="space-y-2">
          {bills.map((b) => {
            const sb = billStatusBadge(b.status)
            const cb = confidenceBadge(b.confidence)
            return (
              <Card key={b.id} className="hover:shadow-md transition-shadow cursor-pointer" >
                <CardContent className="p-3" >
                  <button onClick={() => setSelected(b)} className="w-full text-left">
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-sm">{b.supplier || "Unknown supplier"}</span>
                          <Badge className={cn("text-[10px]", sb.color)}>{sb.label}</Badge>
                          <Badge className={cn("text-[10px]", cb.color)}>{cb.label}</Badge>
                          {b.detectedLanguage && (
                            <Badge variant="outline" className="text-[10px]">{b.detectedLanguage.toUpperCase()}</Badge>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {b.invoiceNumber ? `Inv #${b.invoiceNumber} · ` : ""}
                          {relativeTime(b.createdAt)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold text-sm">{formatINR(b.grandTotal)}</div>
                        <div className="text-[10px] text-muted-foreground">{b.invoiceDate ? formatDate(b.invoiceDate) : ""}</div>
                      </div>
                    </div>
                  </button>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Bill detail dialog */}
      {selected && (
        <Dialog open={!!selected} onOpenChange={(v) => !v && setSelected(null)}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Bill Detail — {selected.supplier || "Unknown supplier"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-muted-foreground">Status</div>
                  <Badge className={cn("text-[10px]", billStatusBadge(selected.status).color)}>
                    {billStatusBadge(selected.status).label}
                  </Badge>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Confidence</div>
                  <Badge className={cn("text-[10px]", confidenceBadge(selected.confidence).color)}>
                    {confidenceBadge(selected.confidence).label}
                  </Badge>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Invoice #</div>
                  <div className="font-medium">{selected.invoiceNumber || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Invoice Date</div>
                  <div className="font-medium">{selected.invoiceDate ? formatDate(selected.invoiceDate) : "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Subtotal</div>
                  <div className="font-medium">{formatINR(selected.subtotal)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Tax</div>
                  <div className="font-medium">{formatINR(selected.taxAmount)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Grand Total</div>
                  <div className="font-bold text-brand">{formatINR(selected.grandTotal)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Scanned</div>
                  <div className="font-medium">{formatDateTime(selected.createdAt)}</div>
                </div>
              </div>

              {selected.errorMessage && (
                <div className="p-2 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                  Error: {selected.errorMessage}
                </div>
              )}

              {(() => {
                try {
                  const items = JSON.parse(selected.extractedItems || "[]")
                  if (!Array.isArray(items) || items.length === 0) return null
                  return (
                    <div className="border rounded">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Name</TableHead>
                            <TableHead className="text-right">Qty</TableHead>
                            <TableHead className="text-right">Price</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {items.map((it: any, i: number) => (
                            <TableRow key={i}>
                              <TableCell className="text-sm">{it.name}{it.brand ? ` (${it.brand})` : ""}</TableCell>
                              <TableCell className="text-right text-sm">{it.quantity} {it.unit}</TableCell>
                              <TableCell className="text-right text-sm">{formatINR(it.unit_price || 0)}</TableCell>
                              <TableCell className="text-right text-sm font-medium">{formatINR(it.total_price || 0)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )
                } catch { return null }
              })()}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setSelected(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 6: CUSTOMERS
// ═══════════════════════════════════════════════════════════════════════════

function KiranaCustomersView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<"all" | "kirana">("all")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<Customer | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ customers: Customer[] }>(`/api/v1/customers?limit=100${search ? `&search=${encodeURIComponent(search)}` : ""}`)
      .then((r) => setCustomers(r.customers || []))
      .catch(() => toast.error("Failed to load customers"))
      .finally(() => setLoading(false))
  }, [search])

  useEffect(() => { load() }, [load])

  const filtered = filter === "kirana"
    ? customers.filter((c) => (c.loyaltyTier != null) || (c.khaataBalance != null && c.khaataBalance !== 0))
    : customers

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 flex items-center gap-2 flex-wrap">
          <div className="flex-1 min-w-[200px] relative">
            <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Search by name or phone…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
            />
          </div>
          <div className="flex items-center gap-1 border rounded-md p-1">
            <button
              onClick={() => setFilter("all")}
              className={cn("px-3 py-1 text-xs rounded", filter === "all" ? "bg-brand text-brand-foreground" : "text-muted-foreground")}
            >All</button>
            <button
              onClick={() => setFilter("kirana")}
              className={cn("px-3 py-1 text-xs rounded", filter === "kirana" ? "bg-brand text-brand-foreground" : "text-muted-foreground")}
            >Kirana only</button>
          </div>
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingBlock label="Loading customers…" />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Users} title="No customers found" subtitle="Customers appear here automatically when they make a sale." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((c) => {
            const tier = loyaltyTierBadge(c.loyaltyTier)
            const owes = (c.khaataBalance ?? 0) > 0
            const storeOwes = (c.khaataBalance ?? 0) < 0
            return (
              <Card key={c.id} className="hover:shadow-md transition-shadow cursor-pointer" onClick={() => setSelected(c)}>
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-sm truncate">{c.name || "Walk-in"}</div>
                      <div className="text-xs text-muted-foreground flex items-center gap-1">
                        <Phone className="w-3 h-3" /> {c.phone || "—"}
                      </div>
                    </div>
                    {tier && <Badge className={cn("text-[10px]", tier.color)}>{tier.label}</Badge>}
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <div>
                      <div className="text-muted-foreground">Total Spent</div>
                      <div className="font-medium">{formatINR(c.totalSpent ?? c.lifetimeValue ?? 0)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-muted-foreground">Khaata Balance</div>
                      <div className={cn(
                        "font-medium",
                        owes ? "text-red-600" : storeOwes ? "text-green-600" : "text-muted-foreground"
                      )}>
                        {formatINR(c.khaataBalance ?? 0)}
                      </div>
                    </div>
                  </div>
                  {owes && (
                    <Badge className="bg-red-100 text-red-700 text-[10px]">Customer owes store</Badge>
                  )}
                  {storeOwes && (
                    <Badge className="bg-green-100 text-green-700 text-[10px]">Store owes customer</Badge>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Customer detail dialog */}
      {selected && (
        <CustomerDetailDialog
          customer={selected}
          onOpenChange={(v) => !v && setSelected(null)}
          onSettled={() => { load(); onRefresh() }}
        />
      )}
    </div>
  )
}

function CustomerDetailDialog({
  customer, onOpenChange, onSettled,
}: {
  customer: Customer
  onOpenChange: (v: boolean) => void
  onSettled: () => void
}) {
  const [tab, setTab] = useState<"ledger" | "profile">("ledger")
  const [ledger, setLedger] = useState<LedgerEntry[]>([])
  const [balance, setBalance] = useState<number>(0)
  const [loadingLedger, setLoadingLedger] = useState(true)
  const [settleAmt, setSettleAmt] = useState("")
  const [settleMethod, setSettleMethod] = useState("cash")
  const [settling, setSettling] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const loadLedger = useCallback(() => {
    setLoadingLedger(true)
    api.get<{ entries: LedgerEntry[]; total: number; currentBalance: number }>(
      `/api/v1/kirana/customer-ledger?customerId=${customer.id}&limit=50`
    ).then((r) => {
      setLedger(r.entries || [])
      setBalance(r.currentBalance ?? 0)
    }).catch(() => {}).finally(() => setLoadingLedger(false))
  }, [customer.id])

  useEffect(() => { loadLedger() }, [loadLedger])

  const handleSettle = async () => {
    const amt = Number(settleAmt)
    if (!amt || amt <= 0) {
      toast.error("Enter a valid settlement amount")
      return
    }
    if (amt > (customer.khaataBalance ?? 0)) {
      toast.error(`Amount exceeds outstanding due of ${formatINR(customer.khaataBalance ?? 0)}`)
      return
    }
    setSettling(true)
    try {
      await api.post(`/api/v1/kirana/customer-ledger/settle`, {
        customerId: customer.id,
        amount: amt,
        paymentMethod: settleMethod,
      })
      toast.success(`Settled ${formatINR(amt)} via ${settleMethod}`)
      setSettleAmt("")
      loadLedger()
      onSettled()
    } catch (e: any) {
      toast.error(e.message || "Failed to settle")
    } finally {
      setSettling(false)
    }
  }

  // Delete customer with guards (BizzAI gap #10). The backend
  // (deleteCustomer in kirana-customer-ledger.ts) refuses to delete if:
  //   1. Khaata balance ≠ 0 (customer owes or is owed money)
  //   2. There are unpaid or partial invoices (status not cancelled)
  // In either case the API returns 400 with a descriptive message — we
  // surface that to the user via toast.error.
  const handleDeleteCustomer = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/kirana/customers/${customer.id}`)
      toast.success("Customer deleted")
      onOpenChange(false)
      onSettled()
    } catch (e: any) {
      // ApiError carries the status code — but the message field is the
      // important bit (it explains WHY deletion was refused).
      const msg = e?.message || "Failed to delete customer"
      if (e?.status === 400) {
        toast.error(msg, { duration: 6000 })
      } else {
        toast.error(msg)
      }
    } finally {
      setDeleting(false)
      setConfirmingDelete(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="w-4 h-4" /> {customer.name || "Walk-in customer"}
          </DialogTitle>
          <DialogDescription>
            {customer.phone || "No phone"} · {customer.segment || "new"} ·
            {" "}{customer.totalOrders ?? 0} orders · {formatINR(customer.totalSpent ?? customer.lifetimeValue ?? 0)} spent
          </DialogDescription>
        </DialogHeader>

        {/* Khaata summary */}
        <div className="grid grid-cols-2 gap-2 p-3 bg-muted/40 rounded-lg">
          <div>
            <div className="text-xs text-muted-foreground">Current Khaata Balance</div>
            <div className={cn("text-xl font-bold", (customer.khaataBalance ?? 0) > 0 ? "text-red-600" : (customer.khaataBalance ?? 0) < 0 ? "text-green-600" : "")}>
              {formatINR(customer.khaataBalance ?? 0)}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Loyalty Tier</div>
            <div className="text-xl font-bold capitalize">{customer.loyaltyTier || "—"}</div>
          </div>
        </div>

        {/* Tabs */}
        <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="ledger">Ledger</TabsTrigger>
            <TabsTrigger value="profile">Profile</TabsTrigger>
          </TabsList>

          <TabsContent value="ledger" className="space-y-3">
            {loadingLedger ? (
              <LoadingBlock label="Loading ledger…" />
            ) : ledger.length === 0 ? (
              <div className="text-sm text-muted-foreground p-4 text-center">No ledger entries yet.</div>
            ) : (
              <div className="border rounded-md max-h-72 overflow-y-auto scroll-thin">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead className="text-right">Balance</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ledger.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell className="text-xs">{formatDate(e.createdAt)}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{e.type}</Badge>
                        </TableCell>
                        <TableCell className="text-xs">{e.description || "—"}</TableCell>
                        <TableCell className={cn("text-right text-xs font-medium", e.amount > 0 ? "text-red-600" : "text-green-600")}>
                          {e.amount > 0 ? "+" : ""}{formatINR(e.amount)}
                        </TableCell>
                        <TableCell className="text-right text-xs">{formatINR(e.balanceAfter)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {/* Settle due */}
            {(customer.khaataBalance ?? 0) > 0 && (
              <div className="p-3 border border-amber-200 bg-amber-50/40 rounded-lg space-y-2">
                <div className="text-sm font-medium flex items-center gap-1">
                  <Wallet className="w-4 h-4 text-amber-600" /> Settle Due
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Input
                    type="number"
                    step="0.01"
                    value={settleAmt}
                    onChange={(e) => setSettleAmt(e.target.value)}
                    placeholder="Amount ₹"
                    className="col-span-1"
                  />
                  <Select value={settleMethod} onValueChange={setSettleMethod}>
                    <SelectTrigger className="col-span-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="upi">UPI</SelectItem>
                      <SelectItem value="card">Card</SelectItem>
                      <SelectItem value="bank_transfer">Bank</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button onClick={handleSettle} disabled={settling} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                    {settling ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
                    Settle
                  </Button>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="profile" className="space-y-2 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-muted-foreground">Phone:</span> {customer.phone || "—"}</div>
              <div><span className="text-muted-foreground">City:</span> {customer.city || "—"}</div>
              <div><span className="text-muted-foreground">Segment:</span> {customer.segment || "new"}</div>
              <div><span className="text-muted-foreground">Tier:</span> {customer.loyaltyTier || "—"}</div>
              <div><span className="text-muted-foreground">Total Orders:</span> {customer.totalOrders ?? 0}</div>
              <div><span className="text-muted-foreground">Lifetime Value:</span> {formatINR(customer.lifetimeValue ?? 0)}</div>
              <div><span className="text-muted-foreground">Last Visit:</span> {customer.lastVisitAt ? formatDate(customer.lastVisitAt) : "—"}</div>
              <div><span className="text-muted-foreground">WhatsApp Opt-in:</span> {customer.isOptedIn ? "Yes" : "No"}</div>
            </div>

            {/* Danger zone — delete with guards */}
            <div className="mt-3 p-3 border border-red-200 bg-red-50/40 rounded-lg space-y-2">
              <div className="text-sm font-medium flex items-center gap-1 text-red-700">
                <Trash2 className="w-4 h-4" /> Danger Zone
              </div>
              <div className="text-xs text-red-800/80">
                Deleting a customer preserves their invoice history (customerId becomes "walk-in")
                but removes the customer record. Blocked if the customer has outstanding dues or
                unpaid invoices.
              </div>
              {!confirmingDelete ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="text-red-700 border-red-300 hover:bg-red-100"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete Customer
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleDeleteCustomer}
                    disabled={deleting}
                  >
                    {deleting ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Trash2 className="w-3.5 h-3.5 mr-1" />}
                    Confirm Delete
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirmingDelete(false)} disabled={deleting}>
                    Cancel
                  </Button>
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 7: RETURNS
// ═══════════════════════════════════════════════════════════════════════════

function KiranaReturnsView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [returns, setReturns] = useState<ReturnRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [showWizard, setShowWizard] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ returns: ReturnRecord[] }>(`/api/v1/kirana/returns?limit=100`)
      .then((r) => setReturns(r.returns || []))
      .catch(() => toast.error("Failed to load returns"))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDelete = async (id: string) => {
    if (!confirm("Reverse this return? Stock will be decremented back and credit restored to customer.")) return
    try {
      await api.delete(`/api/v1/kirana/returns/${id}`)
      toast.success("Return reversed")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message || "Failed to reverse return")
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 flex items-center justify-between gap-2 flex-wrap">
          <div className="text-sm text-muted-foreground">{returns.length} return{returns.length === 1 ? "" : "s"} recorded</div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowWizard(true)}>
              <Undo2 className="w-3.5 h-3.5 mr-1" /> New Return
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingBlock label="Loading returns…" />
      ) : returns.length === 0 ? (
        <EmptyState icon={Undo2} title="No returns yet" subtitle="Process a customer return with the New Return wizard." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Return Code</TableHead>
                  <TableHead>Invoice #</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Refund</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-center">Reverse</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {returns.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-sm font-medium">{r.returnCode || "—"}</TableCell>
                    <TableCell className="text-sm">{r.invoiceNumber || "—"}</TableCell>
                    <TableCell className="text-xs">{formatDate(r.returnDate)}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn("text-[10px]",
                        r.returnType === "full" ? "bg-orange-50 text-orange-700" : "bg-gray-50 text-gray-700"
                      )}>{r.returnType}</Badge>
                    </TableCell>
                    <TableCell className="text-xs capitalize">{r.actualRefundMethod || r.refundMethod}</TableCell>
                    <TableCell className="text-right text-sm font-medium">{formatINR(r.totalReturnAmount)}</TableCell>
                    <TableCell>
                      <Badge className={cn("text-[10px]",
                        r.status === "processed" ? "bg-green-100 text-green-700" :
                          r.status === "reversed" ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-700"
                      )}>{r.status}</Badge>
                    </TableCell>
                    <TableCell className="text-center">
                      {r.status !== "reversed" && (
                        <Button variant="ghost" size="sm" onClick={() => handleDelete(r.id)}>
                          <Undo2 className="w-3.5 h-3.5 text-red-500" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {showWizard && (
        <ReturnWizardDialog
          open={showWizard}
          onOpenChange={setShowWizard}
          onDone={() => { load(); onRefresh() }}
        />
      )}
    </div>
  )
}

function ReturnWizardDialog({
  open, onOpenChange, onDone,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onDone: () => void
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [invoiceNumber, setInvoiceNumber] = useState("")
  const [invoice, setInvoice] = useState<Sale | null>(null)
  const [items, setItems] = useState<any[]>([])
  const [loadingInvoice, setLoadingInvoice] = useState(false)
  const [refundMethod, setRefundMethod] = useState<"original_payment" | "cash" | "credit" | "upi" | "bank_transfer">("original_payment")
  const [processing, setProcessing] = useState(false)

  const handleFetchInvoice = async () => {
    if (!invoiceNumber.trim()) {
      toast.error("Enter an invoice number")
      return
    }
    setLoadingInvoice(true)
    try {
      // Try fetching via sales list filter (the sales route supports from/to/limit)
      const r = await api.get<Sale[]>(`/api/v1/kirana/sales?limit=500`)
      const found = r.find((s) => s.invoiceNumber === invoiceNumber.trim())
      if (!found) {
        toast.error(`Invoice ${invoiceNumber} not found`)
        return
      }
      setInvoice(found)
      const parsed = Array.isArray(found.items) ? found.items : []
      setItems(parsed.map((it: any) => ({
        productId: it.productId,
        name: it.name,
        qtySold: it.qty,
        returnedQty: 0,
        condition: "good",
        reason: "",
        lineTotal: it.lineTotal,
      })))
      setStep(2)
    } catch (e: any) {
      toast.error(e.message || "Failed to find invoice")
    } finally {
      setLoadingInvoice(false)
    }
  }

  const totalRefund = items.reduce((s, it) =>
    s + (it.returnedQty > 0 ? (it.lineTotal / it.qtySold) * it.returnedQty : 0), 0
  )

  const handleProcess = async () => {
    const valid = items.filter((it) => it.returnedQty > 0)
    if (valid.length === 0) {
      toast.error("Enter returned quantity for at least one item")
      return
    }
    if (!invoice) return
    setProcessing(true)
    try {
      const r = await api.post<{ returnCode: string; totalReturnAmount: number }>(`/api/v1/kirana/returns`, {
        invoiceId: invoice.id,
        items: valid.map((it) => ({
          productId: it.productId,
          returnedQty: it.returnedQty,
          condition: it.condition,
          reason: it.reason || undefined,
        })),
        refundMethod,
      })
      toast.success(`Return processed: ${r.returnCode} · ${formatINR(r.totalReturnAmount)}`)
      onOpenChange(false)
      onDone()
    } catch (e: any) {
      toast.error(e.message || "Failed to process return")
    } finally {
      setProcessing(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Undo2 className="w-4 h-4" /> New Return — Step {step} of 3
          </DialogTitle>
        </DialogHeader>

        {/* Step 1: Enter invoice */}
        {step === 1 && (
          <div className="space-y-3 py-2">
            <Label className="text-xs">Invoice Number *</Label>
            <div className="flex gap-2">
              <Input
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="INV-00001"
                onKeyDown={(e) => e.key === "Enter" && handleFetchInvoice()}
              />
              <Button onClick={handleFetchInvoice} disabled={loadingInvoice}>
                {loadingInvoice ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Search className="w-3.5 h-3.5 mr-1" />}
                Find Invoice
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Enter the invoice number printed on the customer&apos;s bill.</p>
          </div>
        )}

        {/* Step 2: Per-item return quantities */}
        {step === 2 && invoice && (
          <div className="space-y-3 py-2">
            <div className="text-sm">
              Invoice <span className="font-medium">{invoice.invoiceNumber}</span> · {invoice.customerName || "Walk-in"} · {formatINR(invoice.totalAmount)}
            </div>
            <div className="border rounded-md">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead>
                    <TableHead className="text-right">Sold</TableHead>
                    <TableHead className="text-right">Return Qty</TableHead>
                    <TableHead>Condition</TableHead>
                    <TableHead>Reason</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((it, i) => (
                    <TableRow key={i}>
                      <TableCell className="text-sm">{it.name}</TableCell>
                      <TableCell className="text-right text-sm">{it.qtySold}</TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          min="0"
                          max={it.qtySold}
                          value={it.returnedQty || ""}
                          onChange={(e) => setItems(prev => prev.map((x, j) =>
                            j === i ? { ...x, returnedQty: Math.min(it.qtySold, Math.max(0, Number(e.target.value))) } : x
                          ))}
                          className="h-7 text-xs w-16 ml-auto"
                        />
                      </TableCell>
                      <TableCell>
                        <Select
                          value={it.condition}
                          onValueChange={(v) => setItems(prev => prev.map((x, j) => j === i ? { ...x, condition: v } : x))}
                        >
                          <SelectTrigger className="h-7 text-xs w-[120px]"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="good">Good (restock)</SelectItem>
                            <SelectItem value="damaged">Damaged</SelectItem>
                            <SelectItem value="expired">Expired</SelectItem>
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Input
                          value={it.reason || ""}
                          onChange={(e) => setItems(prev => prev.map((x, j) => j === i ? { ...x, reason: e.target.value } : x))}
                          placeholder="Optional reason"
                          className="h-7 text-xs"
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(1)}><ChevronLeft className="w-3.5 h-3.5 mr-1" /> Back</Button>
              <Button onClick={() => setStep(3)}>Next <ChevronRight className="w-3.5 h-3.5 ml-1" /></Button>
            </div>
          </div>
        )}

        {/* Step 3: Refund method + summary */}
        {step === 3 && invoice && (
          <div className="space-y-3 py-2">
            <div className="p-3 bg-muted/40 rounded-lg space-y-1">
              <div className="text-sm font-medium">Return Summary</div>
              <div className="text-xs text-muted-foreground">
                {items.filter((it) => it.returnedQty > 0).length} item(s) being returned
              </div>
              <div className="text-lg font-bold text-brand">{formatINR(totalRefund)}</div>
            </div>

            <div>
              <Label className="text-xs">Refund Method</Label>
              <Select value={refundMethod} onValueChange={(v) => setRefundMethod(v as any)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="original_payment">Original payment ({invoice.paymentMode})</SelectItem>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="credit">Credit to khaata</SelectItem>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="bank_transfer">Bank transfer</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                &quot;Original payment&quot; auto-resolves based on the invoice&apos;s payment mode (cash → cash refund, UPI/card → credit on ledger).
              </p>
            </div>

            <div className="flex justify-between pt-2">
              <Button variant="outline" onClick={() => setStep(2)}><ChevronLeft className="w-3.5 h-3.5 mr-1" /> Back</Button>
              <Button onClick={handleProcess} disabled={processing} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                {processing ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
                Process Return
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 8: REPORTS
// ═══════════════════════════════════════════════════════════════════════════

function KiranaReportsView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [preset, setPreset] = useState<string>("this_month")
  const [sales, setSales] = useState<any>(null)
  const [profit, setProfit] = useState<any>(null)
  const [inventory, setInventory] = useState<any>(null)
  const [customer, setCustomer] = useState<any>(null)
  // Audit log (BizzAI gap #5) — fetched alongside the other reports.
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([])
  const [auditTotal, setAuditTotal] = useState(0)
  const [verifying, setVerifying] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<any>(`/api/v1/kirana/reports/sales?preset=${preset}`).catch(() => null),
      api.get<any>(`/api/v1/kirana/reports/profit?preset=${preset}`).catch(() => null),
      api.get<any>(`/api/v1/kirana/reports/inventory`).catch(() => null),
      api.get<any>(`/api/v1/kirana/reports/customers`).catch(() => null),
      api.get<{ entries: AuditLogEntry[]; total: number } | AuditLogEntry[]>(`/api/v1/kirana/audit-log?limit=50`).catch(() => null),
    ]).then(([s, p, inv, c, audit]) => {
      if (s) setSales(s)
      if (p) setProfit(p)
      if (inv) setInventory(inv)
      if (c) setCustomer(c)
      if (audit) {
        if (Array.isArray(audit)) {
          setAuditEntries(audit)
          setAuditTotal(audit.length)
        } else {
          setAuditEntries(audit.entries || [])
          setAuditTotal(audit.total ?? audit.entries?.length ?? 0)
        }
      }
    }).finally(() => setLoading(false))
  }, [preset])

  useEffect(() => { load() }, [load])

  // Walk the entire audit chain on the server and report any broken links
  // (deleted rows) or hash mismatches (tampered rows). GST compliance check.
  const handleVerifyChain = async () => {
    setVerifying(true)
    try {
      const r = await api.get<AuditVerifyResult>(`/api/v1/kirana/audit-log/verify`)
      if (r?.isIntact) {
        toast.success(`Audit chain valid — ${r.totalRows} rows verified`)
      } else {
        const broken = r?.brokenLinks?.length ?? 0
        toast.error(`WARNING: Broken links detected — ${broken} tampered/out-of-order row${broken === 1 ? "" : "s"} found`, { duration: 8000 })
      }
    } catch (e: any) {
      toast.error(e.message || "Failed to verify audit chain")
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Preset selector */}
      <Card>
        <CardContent className="p-4 flex items-center gap-2 flex-wrap">
          <Calendar className="w-4 h-4 text-muted-foreground" />
          <Label className="text-xs">Period:</Label>
          <Select value={preset} onValueChange={setPreset}>
            <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {REPORT_PRESETS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={load} className="ml-auto">
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingBlock label="Loading reports…" />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Sales report */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-brand" /> Sales Report
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {sales ? (
                <>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <ReportStat label="Invoices" value={String(sales.totalInvoices ?? 0)} />
                    <ReportStat label="Revenue" value={formatINR(sales.totalRevenue ?? 0)} />
                    <ReportStat label="Collected" value={formatINR(sales.totalCollected ?? 0)} />
                    <ReportStat label="Avg Bill" value={formatINR(sales.averageBillValue ?? 0)} />
                    <ReportStat label="Discounts" value={formatINR(sales.totalDiscount ?? 0)} />
                    <ReportStat label="Tax" value={formatINR(sales.totalTax ?? 0)} />
                  </div>
                  {sales.topSellingItems?.length > 0 && (
                    <div>
                      <div className="text-xs font-medium text-muted-foreground mb-1">Top Items</div>
                      <div className="space-y-1 max-h-32 overflow-y-auto scroll-thin">
                        {sales.topSellingItems.slice(0, 5).map((it: any, i: number) => (
                          <div key={i} className="flex justify-between text-xs p-1.5 border rounded">
                            <span className="truncate">{it.name}</span>
                            <span className="font-medium shrink-0 ml-2">{it.qtySold} · {formatINR(it.revenue)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-muted-foreground">No data for this period</div>
              )}
            </CardContent>
          </Card>

          {/* Profit report */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <IndianRupee className="w-4 h-4 text-brand" /> Profit Report
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {profit ? (
                <>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <ReportStat label="Revenue" value={formatINR(profit.totalRevenue ?? 0)} />
                    <ReportStat label="Cost" value={formatINR(profit.totalCost ?? 0)} />
                    <ReportStat label="Gross Profit" value={formatINR(profit.grossProfit ?? 0)} accent="green" />
                    <ReportStat label="Margin %" value={`${(profit.profitMargin ?? 0).toFixed(1)}%`} accent="green" />
                  </div>
                  {profit.topProfitItems?.length > 0 && (
                    <div>
                      <div className="text-xs font-medium text-muted-foreground mb-1">Top Profit Items</div>
                      <div className="space-y-1 max-h-32 overflow-y-auto scroll-thin">
                        {profit.topProfitItems.slice(0, 5).map((it: any, i: number) => (
                          <div key={i} className="flex justify-between text-xs p-1.5 border rounded">
                            <span className="truncate">{it.name}</span>
                            <span className="font-medium shrink-0 ml-2 text-green-700">+{formatINR(it.profit)} · {it.margin.toFixed(0)}%</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-muted-foreground">No data for this period</div>
              )}
            </CardContent>
          </Card>

          {/* Inventory report */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Package2 className="w-4 h-4 text-brand" /> Inventory Report
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {inventory ? (
                <>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <ReportStat label="Products" value={String(inventory.totalProducts ?? 0)} />
                    <ReportStat label="Stock Value" value={formatINR(inventory.totalStockValue ?? 0)} />
                    <ReportStat label="Low Stock" value={String(inventory.lowStockItems?.length ?? 0)} accent="amber" />
                    <ReportStat label="Out of Stock" value={String(inventory.outOfStockItems?.length ?? 0)} accent="red" />
                  </div>
                  {inventory.categoryBreakdown?.length > 0 && (
                    <div>
                      <div className="text-xs font-medium text-muted-foreground mb-1">By Category</div>
                      <div className="space-y-1 max-h-32 overflow-y-auto scroll-thin">
                        {inventory.categoryBreakdown.slice(0, 5).map((c: any, i: number) => (
                          <div key={i} className="flex justify-between text-xs p-1.5 border rounded">
                            <span className="truncate">{c.category}</span>
                            <span className="font-medium shrink-0 ml-2">{c.count} · {formatINR(c.stockValue)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-muted-foreground">No data</div>
              )}
            </CardContent>
          </Card>

          {/* Customer report */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="w-4 h-4 text-brand" /> Customer Report
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {customer ? (
                <>
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <ReportStat label="Total" value={String(customer.totalCustomers ?? 0)} />
                    <ReportStat label="With Dues" value={String(customer.customersWithDues ?? 0)} accent="red" />
                    <ReportStat label="Outstanding" value={formatINR(customer.totalOutstanding ?? 0)} accent="red" />
                  </div>
                  {customer.topCustomersBySpend?.length > 0 && (
                    <div>
                      <div className="text-xs font-medium text-muted-foreground mb-1">Top Customers</div>
                      <div className="space-y-1 max-h-32 overflow-y-auto scroll-thin">
                        {customer.topCustomersBySpend.slice(0, 5).map((c: any, i: number) => (
                          <div key={i} className="flex justify-between text-xs p-1.5 border rounded">
                            <span className="truncate">{c.name || c.phone}</span>
                            <span className="font-medium shrink-0 ml-2">{c.totalOrders} · {formatINR(c.totalSpent)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-sm text-muted-foreground">No data</div>
              )}
            </CardContent>
          </Card>

          {/* Audit log (BizzAI gap #5) — tamper-evident hash-chained record of
              every important kirana action. Spans both columns to fit the table. */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="text-base flex items-center gap-2">
                  <ScrollText className="w-4 h-4 text-brand" /> Audit Log
                  <Badge variant="outline" className="text-[10px] ml-1">{auditTotal} total</Badge>
                </CardTitle>
                <Button size="sm" variant="outline" onClick={handleVerifyChain} disabled={verifying}>
                  {verifying ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
                  Verify Chain
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="text-xs text-muted-foreground">
                Hash-chained audit trail (SHA-256). Verifying the chain confirms no rows have been
                tampered with or deleted — required for GST compliance audits.
              </div>
              {auditEntries.length === 0 ? (
                <div className="text-sm text-muted-foreground p-4 text-center">
                  No audit events recorded yet. Stock adjustments, sales, returns, customer
                  settlements, and expense/bill/bank transactions all write entries here.
                </div>
              ) : (
                <div className="border rounded-md max-h-80 overflow-y-auto scroll-thin">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Timestamp</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead>Entity</TableHead>
                        <TableHead>Entity ID</TableHead>
                        <TableHead>User</TableHead>
                        <TableHead>Hash</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {auditEntries.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="text-xs whitespace-nowrap">{formatDateTime(e.createdAt)}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">{e.action}</Badge>
                          </TableCell>
                          <TableCell className="text-xs">{e.entityType}</TableCell>
                          <TableCell className="text-xs font-mono text-muted-foreground truncate max-w-[120px]">
                            {e.entityId ? e.entityId.slice(-8) : "—"}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {e.userId ? e.userId.slice(-8) : "system"}
                          </TableCell>
                          <TableCell className="text-[10px] font-mono text-muted-foreground truncate max-w-[100px]">
                            {e.hash ? e.hash.slice(0, 12) + "…" : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}

function ReportStat({ label, value, accent }: { label: string; value: string; accent?: "green" | "red" | "amber" }) {
  return (
    <div className="p-2 bg-muted/40 rounded">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("font-medium",
        accent === "green" && "text-green-700",
        accent === "red" && "text-red-600",
        accent === "amber" && "text-amber-700",
      )}>{value}</div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 9: SUPPLIERS (with Purchases tab)
// ═══════════════════════════════════════════════════════════════════════════

function KiranaSuppliersView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [tab, setTab] = useState<"suppliers" | "purchases">("suppliers")
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [showAddSupplier, setShowAddSupplier] = useState(false)
  const [showNewPurchase, setShowNewPurchase] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<{ suppliers: Supplier[] }>(`/api/v1/kirana/suppliers?search=${encodeURIComponent(search)}`).catch(() => null),
      api.get<{ purchases: PurchaseRecord[] }>(`/api/v1/kirana/purchases?limit=100`).catch(() => null),
    ]).then(([s, p]) => {
      if (s?.suppliers) setSuppliers(s.suppliers)
      if (p?.purchases) setPurchases(p.purchases)
    }).finally(() => setLoading(false))
  }, [search])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="suppliers"><Truck className="w-3.5 h-3.5 mr-1" /> Suppliers ({suppliers.length})</TabsTrigger>
          <TabsTrigger value="purchases"><Package2 className="w-3.5 h-3.5 mr-1" /> Purchases ({purchases.length})</TabsTrigger>
        </TabsList>

        {/* Suppliers tab */}
        <TabsContent value="suppliers" className="space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex-1 min-w-[200px] relative">
              <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search suppliers…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowAddSupplier(true)}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Supplier
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowNewPurchase(true)}>
              <CreditCard className="w-3.5 h-3.5 mr-1" /> New Purchase
            </Button>
          </div>

          {loading ? (
            <LoadingBlock label="Loading suppliers…" />
          ) : suppliers.length === 0 ? (
            <EmptyState icon={Truck} title="No suppliers yet" subtitle="Add a supplier to start recording purchases." />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {suppliers.map((s) => (
                <Card key={s.id}>
                  <CardContent className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">{s.businessName}</div>
                        {s.contactPersonName && <div className="text-xs text-muted-foreground">{s.contactPersonName}</div>}
                      </div>
                      <Badge variant="outline" className={cn("text-[10px]",
                        s.status === "active" ? "bg-green-50 text-green-700" : "bg-gray-50 text-gray-700"
                      )}>{s.status}</Badge>
                    </div>
                    <div className="space-y-0.5 text-xs">
                      {s.contactNo && <div className="flex items-center gap-1"><Phone className="w-3 h-3" /> {s.contactNo}</div>}
                      {s.gstNo && <div className="text-muted-foreground">GST: {s.gstNo}</div>}
                      {s.city && <div className="text-muted-foreground">{s.city}</div>}
                    </div>
                    <div className="flex items-center justify-between text-xs pt-1 border-t">
                      <div>
                        <div className="text-muted-foreground">Outstanding</div>
                        <div className={cn("font-medium", s.outstandingBalance > 0 ? "text-red-600" : "text-muted-foreground")}>
                          {formatINR(s.outstandingBalance)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-muted-foreground">Total Purchases</div>
                        <div className="font-medium">{formatINR(s.totalPurchases)}</div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Purchases tab */}
        <TabsContent value="purchases" className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm text-muted-foreground">{purchases.length} purchase(s) recorded</div>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowNewPurchase(true)}>
              <Plus className="w-3.5 h-3.5 mr-1" /> New Purchase
            </Button>
          </div>
          {loading ? (
            <LoadingBlock label="Loading purchases…" />
          ) : purchases.length === 0 ? (
            <EmptyState icon={Package2} title="No purchases yet" subtitle="Record a stock-in purchase to add inventory." />
          ) : (
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Code</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-center">Items</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {purchases.map((p) => {
                      let itemCount = 0
                      try { itemCount = JSON.parse(p.items || "[]").length } catch { /* */ }
                      return (
                        <TableRow key={p.id}>
                          <TableCell className="text-sm font-medium">{p.purchaseCode || "—"}</TableCell>
                          <TableCell className="text-sm">{p.supplierName || "—"}</TableCell>
                          <TableCell className="text-xs">{formatDate(p.purchaseDate)}</TableCell>
                          <TableCell className="text-center text-sm">{itemCount}</TableCell>
                          <TableCell className="text-right text-sm font-medium">{formatINR(p.totalAmount)}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] capitalize">{p.paymentMode}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge className={cn("text-[10px]",
                              p.paymentStatus === "paid" ? "bg-green-100 text-green-700" :
                                p.paymentStatus === "unpaid" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"
                            )}>{p.paymentStatus}</Badge>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      {showAddSupplier && (
        <SupplierFormDialog
          open={showAddSupplier}
          onOpenChange={setShowAddSupplier}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
      {showNewPurchase && (
        <PurchaseFormDialog
          open={showNewPurchase}
          onOpenChange={setShowNewPurchase}
          suppliers={suppliers}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
    </div>
  )
}

function SupplierFormDialog({
  open, onOpenChange, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    businessName: "", contactPersonName: "", contactNo: "", email: "",
    gstNo: "", city: "", state: "", address: "", supplierType: "wholesaler",
    creditPeriod: "0", notes: "",
  })

  const handleSave = async () => {
    if (!form.businessName.trim()) {
      toast.error("Business name is required")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/suppliers`, {
        businessName: form.businessName.trim(),
        contactPersonName: form.contactPersonName || undefined,
        contactNo: form.contactNo || undefined,
        email: form.email || undefined,
        gstNo: form.gstNo || undefined,
        city: form.city || undefined,
        state: form.state || undefined,
        physicalAddress: form.address || undefined,
        supplierType: form.supplierType,
        creditPeriod: Number(form.creditPeriod) || 0,
        notes: form.notes || undefined,
      })
      toast.success(`${form.businessName} added`)
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to add supplier")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Supplier</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 py-2">
          <div className="col-span-2">
            <Label className="text-xs">Business Name *</Label>
            <Input value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="e.g. Anand Distributors" />
          </div>
          <div>
            <Label className="text-xs">Contact Person</Label>
            <Input value={form.contactPersonName} onChange={(e) => setForm({ ...form, contactPersonName: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Phone</Label>
            <Input value={form.contactNo} onChange={(e) => setForm({ ...form, contactNo: e.target.value })} placeholder="98765 43210" />
          </div>
          <div>
            <Label className="text-xs">Email</Label>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">GST No</Label>
            <Input value={form.gstNo} onChange={(e) => setForm({ ...form, gstNo: e.target.value })} placeholder="27ABCDE1234F1Z5" />
          </div>
          <div>
            <Label className="text-xs">City</Label>
            <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} list="cities-list" />
            <datalist id="cities-list">
              {INDIAN_CITIES.map((c) => <option key={c} value={c} />)}
            </datalist>
          </div>
          <div>
            <Label className="text-xs">State</Label>
            <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Supplier Type</Label>
            <Select value={form.supplierType} onValueChange={(v) => setForm({ ...form, supplierType: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="wholesaler">Wholesaler</SelectItem>
                <SelectItem value="distributor">Distributor</SelectItem>
                <SelectItem value="manufacturer">Manufacturer</SelectItem>
                <SelectItem value="farmer">Farmer</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Credit Period (days)</Label>
            <Input type="number" value={form.creditPeriod} onChange={(e) => setForm({ ...form, creditPeriod: e.target.value })} />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Address</Label>
            <Textarea rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            Add Supplier
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PurchaseFormDialog({
  open, onOpenChange, suppliers, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  suppliers: Supplier[]
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [supplierId, setSupplierId] = useState<string>("")
  const [paymentMode, setPaymentMode] = useState<"cash" | "upi" | "card" | "bank_transfer" | "credit">("cash")
  const [paidAmount, setPaidAmount] = useState("")
  const [lines, setLines] = useState<Array<{ name: string; quantity: string; unit: string; unitCost: string; gstRate: string }>>([
    { name: "", quantity: "1", unit: "piece", unitCost: "0", gstRate: "0" },
  ])

  const addLine = () => setLines([...lines, { name: "", quantity: "1", unit: "piece", unitCost: "0", gstRate: "0" }])
  const removeLine = (i: number) => setLines(lines.filter((_, j) => j !== i))
  const updateLine = (i: number, patch: Partial<typeof lines[0]>) =>
    setLines(lines.map((l, j) => j === i ? { ...l, ...patch } : l))

  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitCost) || 0), 0)

  const handleSave = async () => {
    const validLines = lines.filter((l) => l.name.trim() && Number(l.quantity) > 0)
    if (validLines.length === 0) {
      toast.error("Add at least one valid line item")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/purchases`, {
        supplierId: supplierId || undefined,
        items: validLines.map((l) => ({
          name: l.name.trim(),
          quantity: Number(l.quantity),
          unit: l.unit,
          unitCost: Number(l.unitCost),
          gstRate: Number(l.gstRate) || 0,
        })),
        paymentMode,
        paidAmount: paidAmount ? Number(paidAmount) : undefined,
      })
      toast.success(`Purchase recorded · ${formatINR(total)}`)
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to record purchase")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Purchase (Stock-In)</DialogTitle>
          <DialogDescription>Record a purchase from a supplier. Items will be added to your inventory automatically.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Supplier</Label>
              <Select value={supplierId} onValueChange={setSupplierId}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select supplier (optional)" /></SelectTrigger>
                <SelectContent>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.businessName}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Payment Mode</Label>
              <Select value={paymentMode} onValueChange={(v) => setPaymentMode(v as any)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="upi">UPI</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                  <SelectItem value="credit">Credit (to supplier)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="border rounded-md">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item Name</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">Unit Cost ₹</TableHead>
                  <TableHead className="text-right">GST %</TableHead>
                  <TableHead className="text-right">Line Total</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Input value={l.name} onChange={(e) => updateLine(i, { name: e.target.value })} placeholder="e.g. Tata Salt 1kg" className="h-7 text-xs" />
                    </TableCell>
                    <TableCell>
                      <Input type="number" value={l.quantity} onChange={(e) => updateLine(i, { quantity: e.target.value })} className="h-7 text-xs w-16 ml-auto" />
                    </TableCell>
                    <TableCell>
                      <Select value={l.unit} onValueChange={(v) => updateLine(i, { unit: v })}>
                        <SelectTrigger className="h-7 text-xs w-[90px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {["piece", "kg", "litre", "dozen", "carton", "box", "pack", "gram", "ml"].map((u) => (
                            <SelectItem key={u} value={u}>{u}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <Input type="number" step="0.01" value={l.unitCost} onChange={(e) => updateLine(i, { unitCost: e.target.value })} className="h-7 text-xs w-20 ml-auto" />
                    </TableCell>
                    <TableCell>
                      <Select value={l.gstRate} onValueChange={(v) => updateLine(i, { gstRate: v })}>
                        <SelectTrigger className="h-7 text-xs w-[70px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {["0", "5", "12", "18", "28"].map((r) => <SelectItem key={r} value={r}>{r}%</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="text-right text-sm font-medium">
                      {formatINR((Number(l.quantity) || 0) * (Number(l.unitCost) || 0))}
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm" onClick={() => removeLine(i)} disabled={lines.length === 1}>
                        <X className="w-3.5 h-3.5 text-red-500" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <Button variant="outline" size="sm" onClick={addLine}>
            <Plus className="w-3.5 h-3.5 mr-1" /> Add Line
          </Button>

          <div className="flex items-center justify-between p-3 bg-brand/5 rounded-lg border border-brand/20">
            <div className="text-sm">
              <div className="text-muted-foreground">Total Purchase</div>
              <div className="text-2xl font-bold text-brand">{formatINR(total)}</div>
            </div>
            <div className="w-40">
              <Label className="text-xs">Paid Amount (optional)</Label>
              <Input type="number" step="0.01" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} placeholder={total.toFixed(2)} />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            Record Purchase
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 10: AI ASSISTANT
// ═══════════════════════════════════════════════════════════════════════════

function KiranaAIAssistantView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [sessionId] = useState(() => `kirana-ai-${Date.now()}`)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
  }, [messages, loading])

  const handleSend = async (msg?: string) => {
    const message = (msg ?? input).trim()
    if (!message || loading) return
    setInput("")
    const userMsg: ChatMessage = { role: "user", content: message }
    const newMessages = [...messages, userMsg]
    setMessages(newMessages)
    setLoading(true)

    try {
      const r = await api.post<{
        response: string
        conversationHistory: ChatMessage[]
        cartId?: string
        orderEventId?: string
        invoiceNumber?: string
        toolCallsMade: string[]
      }>(`/api/v1/kirana/ai-order`, {
        message,
        sessionId,
        conversationHistory: messages.map((m) => ({ role: m.role, content: m.content })),
      })
      setMessages([...newMessages, {
        role: "assistant",
        content: r.response,
        toolCalls: r.toolCallsMade,
        invoiceNumber: r.invoiceNumber,
        cartId: r.cartId,
      }])
      if (r.invoiceNumber) {
        onRefresh()
      }
    } catch (e: any) {
      toast.error(e.message || "AI request failed")
      setMessages([...newMessages, {
        role: "assistant",
        content: "I'm sorry, I couldn't process your request right now. Please try again.",
      }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col gap-3" style={{ minHeight: "calc(100vh - 280px)" }}>
      <Card className="flex-1 flex flex-col">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Bot className="w-4 h-4 text-brand" /> AI Store Assistant
            <Badge variant="outline" className="text-[10px] bg-brand/10 text-brand">BizzAI</Badge>
          </CardTitle>
          <div className="text-xs text-muted-foreground">
            Customers chat naturally — the AI checks live stock, builds a cart, and confirms orders using real tool calls.
          </div>
        </CardHeader>

        <CardContent className="flex-1 flex flex-col p-0">
          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto scroll-thin p-4 space-y-3 min-h-[300px]">
            {messages.length === 0 && (
              <div className="text-center py-8 space-y-3">
                <Bot className="w-12 h-12 mx-auto text-brand/40" />
                <div className="text-sm text-muted-foreground">
                  Namaste! I&apos;m your AI store assistant. Try one of these prompts to get started:
                </div>
                <div className="flex flex-wrap gap-2 justify-center">
                  {SUGGESTED_PROMPTS.map((p) => (
                    <button
                      key={p}
                      onClick={() => handleSend(p)}
                      className="px-3 py-1.5 text-xs rounded-full border bg-card hover:bg-accent transition-colors"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn(
                  "max-w-[80%] rounded-lg p-3 text-sm",
                  m.role === "user"
                    ? "bg-brand text-brand-foreground"
                    : "bg-muted/60"
                )}>
                  {m.role === "assistant" && (
                    <div className="flex items-center gap-1 mb-1 text-[10px] opacity-70">
                      <Bot className="w-3 h-3" /> Assistant
                    </div>
                  )}
                  <div className="whitespace-pre-line">{m.content}</div>

                  {/* Tool-call badges */}
                  {m.toolCalls && m.toolCalls.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2 pt-2 border-t border-border/40">
                      <span className="text-[10px] opacity-70">Tools used:</span>
                      {m.toolCalls.map((t, j) => (
                        <Badge key={j} variant="outline" className="text-[9px] bg-brand/10 text-brand border-brand/30">
                          <Sparkles className="w-2.5 h-2.5 mr-0.5" /> {t}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {/* Order-confirmed card */}
                  {m.invoiceNumber && (
                    <div className="mt-2 p-2 bg-green-100/30 border border-green-300 rounded text-xs">
                      <CheckCircle2 className="w-3 h-3 inline mr-1 text-green-700" />
                      Order confirmed: <strong>{m.invoiceNumber}</strong>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="bg-muted/60 rounded-lg p-3 text-sm flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="text-muted-foreground">Assistant is thinking…</span>
                </div>
              </div>
            )}
          </div>

          {/* Input */}
          <div className="border-t p-3 flex gap-2">
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault()
                  handleSend()
                }
              }}
              placeholder="Type a message — try &quot;Give me 2 Amul milk and 1 bread&quot;"
              disabled={loading}
              className="flex-1"
            />
            <Button onClick={() => handleSend()} disabled={loading || !input.trim()} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 11: DISCOVERY (Store Directory)
// ═══════════════════════════════════════════════════════════════════════════

function KiranaDiscoveryView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [directory, setDirectory] = useState<StoreDirectory | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [form, setForm] = useState<StoreDirectory>({
    name: me.tenant.name,
    description: "",
    phone: "",
    address: "",
    city: me.tenant.city || "",
    latitude: null,
    longitude: null,
    upiVpa: "",
    upiName: me.tenant.name,
    isDiscoverable: false,
  })

  const load = useCallback(() => {
    setLoading(true)
    api.get<StoreDirectory>(`/api/v1/kirana/store-directory`)
      .then((d) => {
        setDirectory(d)
        setForm({
          name: d.name || me.tenant.name,
          description: d.description || "",
          phone: d.phone || "",
          address: d.address || "",
          city: d.city || me.tenant.city || "",
          latitude: d.latitude,
          longitude: d.longitude,
          upiVpa: d.upiVpa || "",
          upiName: d.upiName || me.tenant.name,
          isDiscoverable: d.isDiscoverable,
        })
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [me.tenant.name, me.tenant.city])

  useEffect(() => { load() }, [load])

  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      toast.error("Geolocation not supported on this device")
      return
    }
    setDetecting(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({ ...f, latitude: pos.coords.latitude, longitude: pos.coords.longitude }))
        toast.success(`Location detected: ${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}`)
        setDetecting(false)
      },
      (err) => {
        toast.error(err.message || "Failed to detect location")
        setDetecting(false)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Store name is required")
      return
    }
    if (form.upiVpa && !validateUpiVpa(form.upiVpa)) {
      toast.error("UPI VPA looks invalid (format: name@bank)")
      return
    }
    setSaving(true)
    try {
      await api.put(`/api/v1/kirana/store-directory`, {
        name: form.name.trim(),
        description: form.description || undefined,
        phone: form.phone || undefined,
        address: form.address || undefined,
        city: form.city || undefined,
        latitude: form.latitude,
        longitude: form.longitude,
        upiVpa: form.upiVpa || undefined,
        upiName: form.upiName || undefined,
        isDiscoverable: form.isDiscoverable,
      })
      toast.success(form.isDiscoverable ? "Store is now discoverable" : "Store directory saved")
      load()
      onRefresh()
    } catch (e: any) {
      toast.error(e.message || "Failed to save store directory")
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <LoadingBlock label="Loading store directory…" />

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <MapPin className="w-4 h-4 text-brand" /> Store Directory Settings
          </CardTitle>
          <div className="text-xs text-muted-foreground">
            Make your store discoverable to nearby customers via MindStack AI search.
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <Label className="text-xs">Store Name *</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <Label className="text-xs">Description</Label>
              <Textarea
                rows={2}
                value={form.description || ""}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Kirana store selling groceries, dairy, snacks. Open 7am to 10pm."
              />
            </div>
            <div>
              <Label className="text-xs">Phone</Label>
              <Input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="98765 43210" />
            </div>
            <div>
              <Label className="text-xs">City</Label>
              <Input value={form.city || ""} onChange={(e) => setForm({ ...form, city: e.target.value })} list="discovery-cities" />
              <datalist id="discovery-cities">
                {INDIAN_CITIES.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div className="md:col-span-2">
              <Label className="text-xs">Address</Label>
              <Textarea
                rows={2}
                value={form.address || ""}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Shop No 12, Main Road, Near Bus Stand"
              />
            </div>
            <div>
              <Label className="text-xs">Latitude</Label>
              <Input
                type="number"
                step="0.0001"
                value={form.latitude ?? ""}
                onChange={(e) => setForm({ ...form, latitude: e.target.value ? Number(e.target.value) : null })}
                placeholder="19.0760"
              />
            </div>
            <div>
              <Label className="text-xs">Longitude</Label>
              <Input
                type="number"
                step="0.0001"
                value={form.longitude ?? ""}
                onChange={(e) => setForm({ ...form, longitude: e.target.value ? Number(e.target.value) : null })}
                placeholder="72.8777"
              />
            </div>
            <div className="md:col-span-2">
              <Button variant="outline" size="sm" onClick={handleDetectLocation} disabled={detecting}>
                {detecting ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Navigation className="w-3.5 h-3.5 mr-1" />}
                Detect from browser
              </Button>
            </div>
            <div>
              <Label className="text-xs">UPI VPA (for receiving payments)</Label>
              <Input
                value={form.upiVpa || ""}
                onChange={(e) => setForm({ ...form, upiVpa: e.target.value })}
                placeholder="shop@okhdfcbank"
              />
              {form.upiVpa && !validateUpiVpa(form.upiVpa) && (
                <div className="text-[10px] text-red-600 mt-0.5">Invalid VPA format — should be like name@bank</div>
              )}
            </div>
            <div>
              <Label className="text-xs">UPI Name (payee name)</Label>
              <Input
                value={form.upiName || ""}
                onChange={(e) => setForm({ ...form, upiName: e.target.value })}
                placeholder={me.tenant.name}
              />
            </div>
          </div>

          {/* Discoverable switch */}
          <div className="flex items-center justify-between p-3 border rounded-lg bg-muted/40">
            <div>
              <div className="font-medium text-sm flex items-center gap-1">
                <ShieldCheck className="w-4 h-4 text-brand" /> Make my store discoverable
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Allow nearby customers to find your store via MindStack AI search.
              </div>
            </div>
            <Switch checked={form.isDiscoverable} onCheckedChange={(v) => setForm({ ...form, isDiscoverable: v })} />
          </div>

          {/* Privacy note */}
          <div className="p-3 bg-brand/5 border border-brand/20 rounded-lg text-xs">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-brand shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-brand">Privacy guarantee</div>
                <div className="text-muted-foreground mt-0.5">
                  Your <strong>inventory</strong>, <strong>sales</strong>, and <strong>customer data</strong> are NEVER exposed —
                  only your store name, address, and UPI VPA are visible to customers searching MindStack AI.
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={load}>Reset</Button>
            <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
              Save Directory
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Live preview card */}
      <Card className="border-brand/30">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Eye className="w-4 h-4 text-brand" /> Live Preview — How customers see your store
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border p-4 bg-gradient-to-br from-brand/5 to-transparent">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-brand text-brand-foreground">
                  <ShoppingCart className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold truncate">{form.name || "Your Store"}</div>
                  <div className="text-xs text-muted-foreground line-clamp-2">
                    {form.description || "No description yet — add one to attract customers."}
                  </div>
                </div>
              </div>
              {form.isDiscoverable ? (
                <Badge className="bg-green-100 text-green-700 text-[10px]">
                  <span className="w-1.5 h-1.5 bg-green-500 rounded-full mr-1 animate-pulse" /> Discoverable
                </Badge>
              ) : (
                <Badge variant="outline" className="text-[10px] text-muted-foreground">Hidden</Badge>
              )}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 text-xs">
              <div className="flex items-center gap-1 text-muted-foreground">
                <Phone className="w-3 h-3" /> {form.phone || "No phone"}
              </div>
              <div className="flex items-center gap-1 text-muted-foreground">
                <MapPin className="w-3 h-3" /> {form.city || "No city"}
              </div>
              <div className="flex items-center gap-1 text-muted-foreground">
                <Navigation className="w-3 h-3" />
                {form.latitude != null && form.longitude != null
                  ? `${form.latitude.toFixed(4)}, ${form.longitude.toFixed(4)}`
                  : "No GPS"}
              </div>
              <div className="flex items-center gap-1 text-muted-foreground">
                <QrCode className="w-3 h-3" /> {form.upiVpa || "No UPI"}
              </div>
            </div>
            {form.address && (
              <div className="text-xs text-muted-foreground mt-2 pt-2 border-t">
                {form.address}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 12: PROMOTIONS (gap-fix — SuperPOS gap #7)
// ═══════════════════════════════════════════════════════════════════════════

function promotionTypeBadge(type: string): { label: string; color: string; icon: React.ComponentType<{ className?: string }> } {
  switch (type) {
    case "buyxgety":
      return { label: "Buy X Get Y", color: "bg-amber-100 text-amber-700", icon: Gift }
    case "percent":
      return { label: "Percent Off", color: "bg-green-100 text-green-700", icon: Percent }
    case "fixed":
      return { label: "Flat Off", color: "bg-purple-100 text-purple-700", icon: BadgePercent }
    default:
      return { label: type, color: "bg-gray-100 text-gray-700", icon: Tag }
  }
}

function KiranaPromotionsView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [promotions, setPromotions] = useState<Promotion[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<Promotion | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ promotions: Promotion[] } | Promotion[]>(`/api/v1/kirana/promotions`)
      .then((data: any) => {
        if (Array.isArray(data)) setPromotions(data)
        else setPromotions(data?.promotions || [])
      })
      .catch(() => toast.error("Failed to load promotions"))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDelete = async (p: Promotion) => {
    if (!confirm(`Delete promotion "${p.name}"? This cannot be undone.`)) return
    try {
      await api.delete(`/api/v1/kirana/promotions/${p.id}`)
      toast.success("Promotion deleted")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message || "Failed to delete promotion")
    }
  }

  const handleToggleActive = async (p: Promotion) => {
    try {
      await api.put(`/api/v1/kirana/promotions/${p.id}`, { isActive: !p.isActive })
      toast.success(`${p.name} ${p.isActive ? "paused" : "activated"}`)
      load()
    } catch (e: any) {
      toast.error(e.message || "Failed to toggle promotion")
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 flex items-center justify-between gap-2 flex-wrap">
          <div className="text-sm text-muted-foreground">
            {promotions.length} promotion{promotions.length === 1 ? "" : "s"} ·
            {" "}{promotions.filter(p => p.isActive).length} active
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload
            </Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditing(null); setShowForm(true) }}>
              <Plus className="w-3.5 h-3.5 mr-1" /> New Promotion
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingBlock label="Loading promotions…" />
      ) : promotions.length === 0 ? (
        <EmptyState icon={Percent} title="No promotions yet" subtitle="Create a Buy-X-Get-Y, percent, or flat-discount promotion to drive sales." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {promotions.map((p) => {
            const t = promotionTypeBadge(p.type)
            const TypeIcon = t.icon
            const now = new Date()
            const isLive = p.isActive && new Date(p.startDate) <= now && (!p.endDate || new Date(p.endDate) >= now)
            return (
              <Card key={p.id} className={cn("transition-shadow hover:shadow-md", !p.isActive && "opacity-70")}>
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className={cn("flex items-center justify-center w-8 h-8 rounded-lg shrink-0", t.color)}>
                        <TypeIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">{p.name}</div>
                        <div className="text-[10px] text-muted-foreground">
                          {p.scope === "all" ? "All products" : p.scope === "category" ? `Category: ${p.category}` : `Barcode: ${p.productBarcode?.slice(-8) || "—"}`}
                        </div>
                      </div>
                    </div>
                    {isLive ? (
                      <Badge className="text-[10px] bg-green-100 text-green-700">
                        <span className="w-1.5 h-1.5 bg-green-500 rounded-full mr-1 animate-pulse" /> Live
                      </Badge>
                    ) : p.isActive ? (
                      <Badge className="text-[10px] bg-amber-100 text-amber-700">Scheduled</Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">Paused</Badge>
                    )}
                  </div>

                  <div className="text-xs space-y-0.5 bg-muted/40 rounded p-2">
                    {p.type === "buyxgety" && (
                      <div>Buy <strong>{p.requiredQty}</strong> · Get <strong>{p.freeQty}</strong> free</div>
                    )}
                    {p.type === "percent" && (
                      <div><strong>{p.discountPercent}%</strong> off matching items</div>
                    )}
                    {p.type === "fixed" && (
                      <div><strong>{formatINR(p.discountAmount || 0)}</strong> off matching items</div>
                    )}
                    <div className="text-muted-foreground">
                      {formatDate(p.startDate)} → {p.endDate ? formatDate(p.endDate) : "no end"}
                    </div>
                    {p.description && (
                      <div className="text-muted-foreground italic line-clamp-2">{p.description}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => handleToggleActive(p)}
                    >
                      {p.isActive ? "Pause" : "Activate"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => { setEditing(p); setShowForm(true) }}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      onClick={() => handleDelete(p)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {showForm && (
        <PromotionFormDialog
          open={showForm}
          onOpenChange={setShowForm}
          editing={editing}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
    </div>
  )
}

function PromotionFormDialog({
  open, onOpenChange, editing, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: Promotion | null
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<{
    name: string
    description: string
    type: "buyxgety" | "percent" | "fixed"
    scope: "product" | "category" | "all"
    productBarcode: string
    category: string
    requiredQty: string
    freeQty: string
    discountPercent: string
    discountAmount: string
    startDate: string
    endDate: string
    isActive: boolean
  }>({
    name: editing?.name || "",
    description: editing?.description || "",
    type: editing?.type || "percent",
    scope: editing?.scope || "all",
    productBarcode: editing?.productBarcode || "",
    category: editing?.category || KIRANA_CATEGORIES[0],
    requiredQty: editing?.requiredQty?.toString() || "2",
    freeQty: editing?.freeQty?.toString() || "1",
    discountPercent: editing?.discountPercent?.toString() || "10",
    discountAmount: editing?.discountAmount?.toString() || "50",
    startDate: editing?.startDate ? editing.startDate.split("T")[0] : new Date().toISOString().split("T")[0],
    endDate: editing?.endDate ? editing.endDate.split("T")[0] : "",
    isActive: editing?.isActive ?? true,
  })

  useEffect(() => {
    setForm({
      name: editing?.name || "",
      description: editing?.description || "",
      type: editing?.type || "percent",
      scope: editing?.scope || "all",
      productBarcode: editing?.productBarcode || "",
      category: editing?.category || KIRANA_CATEGORIES[0],
      requiredQty: editing?.requiredQty?.toString() || "2",
      freeQty: editing?.freeQty?.toString() || "1",
      discountPercent: editing?.discountPercent?.toString() || "10",
      discountAmount: editing?.discountAmount?.toString() || "50",
      startDate: editing?.startDate ? editing.startDate.split("T")[0] : new Date().toISOString().split("T")[0],
      endDate: editing?.endDate ? editing.endDate.split("T")[0] : "",
      isActive: editing?.isActive ?? true,
    })
  }, [editing, open])

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Promotion name is required")
      return
    }
    if (form.type === "buyxgety") {
      if (Number(form.requiredQty) < 1 || Number(form.freeQty) < 0) {
        toast.error("Buy-X-Get-Y requires requiredQty ≥ 1 and freeQty ≥ 0")
        return
      }
    }
    if (form.type === "percent" && (Number(form.discountPercent) < 0 || Number(form.discountPercent) > 100)) {
      toast.error("Discount percent must be 0-100")
      return
    }
    if (form.type === "fixed" && Number(form.discountAmount) < 0) {
      toast.error("Discount amount cannot be negative")
      return
    }
    if (form.scope === "product" && !form.productBarcode.trim()) {
      toast.error("Product scope requires a barcode")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        name: form.name.trim(),
        description: form.description || null,
        type: form.type,
        scope: form.scope,
        productBarcode: form.scope === "product" ? form.productBarcode.trim() : null,
        category: form.scope === "category" ? form.category : null,
        requiredQty: form.type === "buyxgety" ? Number(form.requiredQty) : null,
        freeQty: form.type === "buyxgety" ? Number(form.freeQty) : null,
        discountPercent: form.type === "percent" ? Number(form.discountPercent) : null,
        discountAmount: form.type === "fixed" ? Number(form.discountAmount) : null,
        startDate: new Date(form.startDate).toISOString(),
        endDate: form.endDate ? new Date(form.endDate).toISOString() : null,
        isActive: form.isActive,
      }
      if (editing) {
        await api.put(`/api/v1/kirana/promotions/${editing.id}`, payload)
        toast.success("Promotion updated")
      } else {
        await api.post(`/api/v1/kirana/promotions`, payload)
        toast.success("Promotion created")
      }
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to save promotion")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Promotion" : "New Promotion"}</DialogTitle>
          <DialogDescription>
            {editing ? `Update ${editing.name}` : "Create a Buy-X-Get-Y, percent, or flat discount promotion"}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 py-2">
          <div className="col-span-2">
            <Label className="text-xs">Promotion Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Buy 2 Get 1 Free Soap" />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Description (optional)</Label>
            <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Internal note — not shown to customers" />
          </div>
          <div>
            <Label className="text-xs">Type</Label>
            <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v as "buyxgety" | "percent" | "fixed" })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="buyxgety">Buy X Get Y Free</SelectItem>
                <SelectItem value="percent">Percent Off</SelectItem>
                <SelectItem value="fixed">Flat Amount Off</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Scope</Label>
            <Select value={form.scope} onValueChange={(v) => setForm({ ...form, scope: v as "product" | "category" | "all" })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Products</SelectItem>
                <SelectItem value="category">Specific Category</SelectItem>
                <SelectItem value="product">Specific Product (by barcode)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {form.scope === "category" && (
            <div className="col-span-2">
              <Label className="text-xs">Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {KIRANA_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {form.scope === "product" && (
            <div className="col-span-2">
              <Label className="text-xs">Product Barcode</Label>
              <Input value={form.productBarcode} onChange={(e) => setForm({ ...form, productBarcode: e.target.value })} placeholder="Scan or paste the product barcode" />
            </div>
          )}

          {form.type === "buyxgety" && (
            <>
              <div>
                <Label className="text-xs">Required Quantity (buy)</Label>
                <Input type="number" min="1" value={form.requiredQty} onChange={(e) => setForm({ ...form, requiredQty: e.target.value })} />
              </div>
              <div>
                <Label className="text-xs">Free Quantity (get)</Label>
                <Input type="number" min="0" value={form.freeQty} onChange={(e) => setForm({ ...form, freeQty: e.target.value })} />
              </div>
            </>
          )}
          {form.type === "percent" && (
            <div>
              <Label className="text-xs">Discount Percent %</Label>
              <Input type="number" min="0" max="100" step="0.5" value={form.discountPercent} onChange={(e) => setForm({ ...form, discountPercent: e.target.value })} />
            </div>
          )}
          {form.type === "fixed" && (
            <div>
              <Label className="text-xs">Discount Amount ₹</Label>
              <Input type="number" min="0" step="0.01" value={form.discountAmount} onChange={(e) => setForm({ ...form, discountAmount: e.target.value })} />
            </div>
          )}

          <div>
            <Label className="text-xs">Start Date</Label>
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">End Date (optional)</Label>
            <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          </div>

          <div className="col-span-2 flex items-center justify-between p-3 border rounded-lg">
            <div>
              <div className="text-sm font-medium">Active</div>
              <div className="text-xs text-muted-foreground">Inactive promotions don't apply at checkout</div>
            </div>
            <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            {editing ? "Save Changes" : "Create Promotion"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 13: EXPENSES (gap-fix — BizzAI gap #3)
// ═══════════════════════════════════════════════════════════════════════════

const EXPENSE_PAYMENT_MODES = [
  { value: "cash", label: "Cash", icon: IndianRupee },
  { value: "upi", label: "UPI", icon: QrCode },
  { value: "bank_transfer", label: "Bank Transfer", icon: Landmark },
  { value: "card", label: "Card", icon: CreditCard },
  { value: "cheque", label: "Cheque", icon: FileText },
] as const

function KiranaExpensesView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [tab, setTab] = useState<"expenses" | "categories">("expenses")
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [categories, setCategories] = useState<ExpenseCategory[]>([])
  const [summary, setSummary] = useState<ExpenseSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [showAddCat, setShowAddCat] = useState(false)
  const [editingCat, setEditingCat] = useState<ExpenseCategory | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    // Current month range for the summary + recent expenses list.
    const now = new Date()
    const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
    const to = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString()
    Promise.all([
      api.get<{ expenses: Expense[] } | Expense[]>(`/api/v1/kirana/expenses?limit=100`).catch(() => null),
      api.get<{ categories: ExpenseCategory[] } | ExpenseCategory[]>(`/api/v1/kirana/expenses/categories`).catch(() => null),
      api.get<ExpenseSummary>(`/api/v1/kirana/expenses/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).catch(() => null),
    ]).then(([e, c, s]) => {
      if (e) {
        if (Array.isArray(e)) setExpenses(e)
        else setExpenses(e.expenses || [])
      }
      if (c) {
        if (Array.isArray(c)) setCategories(c)
        else setCategories(c.categories || [])
      }
      if (s) setSummary(s)
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDeleteExpense = async (exp: Expense) => {
    if (!confirm(`Delete expense "${exp.description}"?`)) return
    try {
      await api.delete(`/api/v1/kirana/expenses/${exp.id}`)
      toast.success("Expense deleted")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message || "Failed to delete expense")
    }
  }

  const handleDeleteCategory = async (cat: ExpenseCategory) => {
    if (!confirm(`Delete category "${cat.name}"? Existing expenses keep their category reference.`)) return
    try {
      await api.delete(`/api/v1/kirana/expenses/categories/${cat.id}`)
      toast.success("Category deleted")
      load()
    } catch (e: any) {
      toast.error(e.message || "Failed to delete category")
    }
  }

  // Bar chart data — top categories by total spend this month.
  const maxCatTotal = summary?.byCategory?.reduce((m, c) => Math.max(m, c.total), 0) || 0

  return (
    <div className="space-y-4">
      {/* Summary card */}
      <Card className="border-brand/30">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <PieChart className="w-4 h-4 text-brand" /> This Month&apos;s Expenses
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingBlock label="Loading summary…" />
          ) : summary ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                <div className="p-3 bg-muted/40 rounded-lg">
                  <div className="text-xs text-muted-foreground">Total Expenses</div>
                  <div className="text-xl font-bold text-red-600">{formatINR(summary.totalExpenses)}</div>
                </div>
                <div className="p-3 bg-muted/40 rounded-lg">
                  <div className="text-xs text-muted-foreground">Transactions</div>
                  <div className="text-xl font-bold">{summary.count}</div>
                </div>
                <div className="p-3 bg-muted/40 rounded-lg">
                  <div className="text-xs text-muted-foreground">Avg per Transaction</div>
                  <div className="text-xl font-bold">{formatINR(summary.count > 0 ? summary.totalExpenses / summary.count : 0)}</div>
                </div>
              </div>

              {/* CSS bar chart — breakdown by category */}
              {summary.byCategory.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-2">By Category</div>
                  <div className="space-y-1.5">
                    {summary.byCategory
                      .sort((a, b) => b.total - a.total)
                      .slice(0, 8)
                      .map((c, i) => {
                        const pct = maxCatTotal > 0 ? (c.total / maxCatTotal) * 100 : 0
                        return (
                          <div key={c.categoryId || `uncat-${i}`} className="flex items-center gap-2 text-xs">
                            <div className="w-28 truncate text-right text-muted-foreground">{c.categoryName}</div>
                            <div className="flex-1 bg-muted rounded h-5 overflow-hidden">
                              <div
                                className="h-full bg-brand/70 transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <div className="w-24 font-medium">{formatINR(c.total)}</div>
                            <div className="w-10 text-muted-foreground text-[10px]">{c.count}×</div>
                          </div>
                        )
                      })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">No expense data this month</div>
          )}
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="expenses"><Receipt className="w-3.5 h-3.5 mr-1" /> Expenses ({expenses.length})</TabsTrigger>
          <TabsTrigger value="categories"><Layers className="w-3.5 h-3.5 mr-1" /> Categories ({categories.length})</TabsTrigger>
        </TabsList>

        {/* Expenses tab */}
        <TabsContent value="expenses" className="space-y-3">
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowAdd(true)}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Expense
            </Button>
          </div>

          {loading ? (
            <LoadingBlock label="Loading expenses…" />
          ) : expenses.length === 0 ? (
            <EmptyState icon={Receipt} title="No expenses yet" subtitle="Record your first expense — rent, electricity, supplies, salaries." />
          ) : (
            <Card>
              <CardContent className="p-0">
                <div className="border rounded-md max-h-[28rem] overflow-y-auto scroll-thin">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead>Payment</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-center">Delete</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {expenses.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="text-xs whitespace-nowrap">{formatDate(e.expenseDate)}</TableCell>
                          <TableCell className="text-sm">
                            <div className="font-medium truncate max-w-[180px]">{e.description}</div>
                            {e.referenceNumber && <div className="text-[10px] text-muted-foreground">Ref: {e.referenceNumber}</div>}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">{e.category?.name || "Uncategorized"}</Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] capitalize">{e.paymentMode}</Badge>
                          </TableCell>
                          <TableCell className="text-right font-medium text-red-600">{formatINR(e.amount)}</TableCell>
                          <TableCell>
                            <Badge className={cn("text-[10px]",
                              e.status === "paid" ? "bg-green-100 text-green-700" :
                                e.status === "pending" ? "bg-amber-100 text-amber-700" : "bg-gray-100 text-gray-700"
                            )}>{e.status}</Badge>
                          </TableCell>
                          <TableCell className="text-center">
                            <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => handleDeleteExpense(e)}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Categories tab */}
        <TabsContent value="categories" className="space-y-3">
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingCat(null); setShowAddCat(true) }}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Category
            </Button>
          </div>

          {loading ? (
            <LoadingBlock label="Loading categories…" />
          ) : categories.length === 0 ? (
            <EmptyState icon={Layers} title="No categories" subtitle="The first time you visit this tab, 10 default Indian kirana categories auto-seed." />
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {categories.map((c) => (
                <Card key={c.id}>
                  <CardContent className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium text-sm truncate flex-1">{c.name}</div>
                      <div className="flex gap-0.5">
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => { setEditingCat(c); setShowAddCat(true) }}>
                          <Pencil className="w-3 h-3" />
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-red-600 hover:bg-red-50" onClick={() => handleDeleteCategory(c)}>
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                    {c.description && <div className="text-xs text-muted-foreground line-clamp-2">{c.description}</div>}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {showAdd && (
        <ExpenseFormDialog
          open={showAdd}
          onOpenChange={setShowAdd}
          categories={categories}
          bankAccounts={[]}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
      {showAddCat && (
        <ExpenseCategoryFormDialog
          open={showAddCat}
          onOpenChange={setShowAddCat}
          editing={editingCat}
          onSaved={() => { load() }}
        />
      )}
    </div>
  )
}

function ExpenseFormDialog({
  open, onOpenChange, categories, bankAccounts, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  categories: ExpenseCategory[]
  bankAccounts: BankAccount[]
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    amount: "",
    description: "",
    categoryId: "",
    paymentMode: "cash",
    bankAccountId: "",
    referenceNumber: "",
    expenseDate: new Date().toISOString().split("T")[0],
    notes: "",
  })

  const handleSave = async () => {
    const amt = Number(form.amount)
    if (!amt || amt <= 0) {
      toast.error("Enter a valid expense amount")
      return
    }
    if (!form.description.trim()) {
      toast.error("Description is required")
      return
    }
    if (form.paymentMode === "bank_transfer" && !form.bankAccountId) {
      toast.error("Bank transfer requires a bank account")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/expenses`, {
        amount: amt,
        description: form.description.trim(),
        categoryId: form.categoryId || null,
        paymentMode: form.paymentMode,
        bankAccountId: form.paymentMode === "bank_transfer" ? form.bankAccountId : null,
        referenceNumber: form.referenceNumber || null,
        expenseDate: new Date(form.expenseDate).toISOString(),
        notes: form.notes || null,
      })
      toast.success("Expense recorded")
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to record expense")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record Expense</DialogTitle>
          <DialogDescription>Track a business expense — rent, electricity, salaries, supplies, etc.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 py-2">
          <div>
            <Label className="text-xs">Amount ₹ *</Label>
            <Input type="number" step="0.01" min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0.00" />
          </div>
          <div>
            <Label className="text-xs">Expense Date</Label>
            <Input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Description *</Label>
            <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="e.g. Monthly shop rent" />
          </div>
          <div>
            <Label className="text-xs">Category</Label>
            <Select value={form.categoryId} onValueChange={(v) => setForm({ ...form, categoryId: v })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select category" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">Uncategorized</SelectItem>
                {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Payment Mode</Label>
            <Select value={form.paymentMode} onValueChange={(v) => setForm({ ...form, paymentMode: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {EXPENSE_PAYMENT_MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {form.paymentMode === "bank_transfer" && (
            <div className="col-span-2">
              <Label className="text-xs">Bank Account *</Label>
              <Select value={form.bankAccountId} onValueChange={(v) => setForm({ ...form, bankAccountId: v })}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select bank account" /></SelectTrigger>
                <SelectContent>
                  {bankAccounts.length === 0 ? (
                    <SelectItem value="" disabled>No bank accounts — add one in Cash & Bank</SelectItem>
                  ) : (
                    bankAccounts.filter(b => b.isActive).map((b) => (
                      <SelectItem key={b.id} value={b.id}>{b.bankName} ····{b.accountNumber.slice(-4)} ({formatINR(b.currentBalance)})</SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label className="text-xs">Reference Number (optional)</Label>
            <Input value={form.referenceNumber} onChange={(e) => setForm({ ...form, referenceNumber: e.target.value })} placeholder="UPI ref / cheque no / bill no" />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Notes (optional)</Label>
            <Textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Additional context for this expense" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            Record Expense
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ExpenseCategoryFormDialog({
  open, onOpenChange, editing, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: ExpenseCategory | null
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    name: editing?.name || "",
    description: editing?.description || "",
  })

  useEffect(() => {
    setForm({ name: editing?.name || "", description: editing?.description || "" })
  }, [editing, open])

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Category name is required")
      return
    }
    setSaving(true)
    try {
      const payload = { name: form.name.trim(), description: form.description || null }
      if (editing) {
        await api.put(`/api/v1/kirana/expenses/categories/${editing.id}`, payload)
        toast.success("Category updated")
      } else {
        await api.post(`/api/v1/kirana/expenses/categories`, payload)
        toast.success("Category created")
      }
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to save category")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Category" : "New Expense Category"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label className="text-xs">Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Marketing" />
          </div>
          <div>
            <Label className="text-xs">Description</Label>
            <Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional note" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            {editing ? "Save Changes" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 14: CASH & BANK (gap-fix — BizzAI gap #2)
// ═══════════════════════════════════════════════════════════════════════════

function KiranaCashBankView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [balance, setBalance] = useState<CashBalance | null>(null)
  const [accounts, setAccounts] = useState<BankAccount[]>([])
  const [transactions, setTransactions] = useState<CashbankTransaction[]>([])
  const [loading, setLoading] = useState(true)
  const [showAddAccount, setShowAddAccount] = useState(false)
  const [showTransfer, setShowTransfer] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<CashBalance>(`/api/v1/kirana/cash-balance`).catch(() => null),
      api.get<{ bankAccounts: BankAccount[] } | BankAccount[]>(`/api/v1/kirana/bank-accounts`).catch(() => null),
      api.get<{ transactions: CashbankTransaction[] } | CashbankTransaction[]>(`/api/v1/kirana/cashbank-transactions?limit=50`).catch(() => null),
    ]).then(([b, a, t]) => {
      if (b) setBalance(b)
      if (a) {
        if (Array.isArray(a)) setAccounts(a)
        else setAccounts(a.bankAccounts || [])
      }
      if (t) {
        if (Array.isArray(t)) setTransactions(t)
        else setTransactions(t.transactions || [])
      }
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDeleteAccount = async (acc: BankAccount) => {
    if (!confirm(`Delete bank account "${acc.bankName} ····${acc.accountNumber.slice(-4)}"? Outstanding balance will be lost.`)) return
    try {
      await api.delete(`/api/v1/kirana/bank-accounts/${acc.id}`)
      toast.success("Bank account deleted")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message || "Failed to delete account")
    }
  }

  return (
    <div className="space-y-4">
      {/* 3 stat cards */}
      {loading ? (
        <LoadingBlock label="Loading cash & bank…" />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Card className="border-green-200 bg-green-50/30">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Wallet className="w-3.5 h-3.5" /> Cash in Hand
                </div>
                <div className="text-2xl font-bold text-green-700 mt-1">
                  {formatINR(balance?.cashBalance ?? 0)}
                </div>
                <div className="text-[10px] text-muted-foreground mt-1">
                  Net cash position (sales in − expenses out)
                </div>
              </CardContent>
            </Card>
            <Card className="border-brand/30 bg-brand/5">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Landmark className="w-3.5 h-3.5" /> Total Bank Balance
                </div>
                <div className="text-2xl font-bold text-brand mt-1">
                  {formatINR(balance?.bankBalance ?? 0)}
                </div>
                <div className="text-[10px] text-muted-foreground mt-1">
                  Across {accounts.filter(a => a.isActive).length} active account{accounts.filter(a => a.isActive).length === 1 ? "" : "s"}
                </div>
              </CardContent>
            </Card>
            <Card className="border-amber-200 bg-amber-50/30">
              <CardContent className="p-4">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <PiggyBank className="w-3.5 h-3.5" /> Total Liquidity
                </div>
                <div className="text-2xl font-bold text-amber-700 mt-1">
                  {formatINR(balance?.totalLiquidity ?? 0)}
                </div>
                <div className="text-[10px] text-muted-foreground mt-1">
                  Cash + bank — what you can deploy today
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Bank accounts list */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="text-base flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-brand" /> Bank Accounts
                </CardTitle>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={load}>
                    <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setShowTransfer(true)} disabled={accounts.filter(a => a.isActive).length < 2}>
                    <ArrowLeftRight className="w-3.5 h-3.5 mr-1" /> Transfer Funds
                  </Button>
                  <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowAddAccount(true)}>
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Bank Account
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {accounts.length === 0 ? (
                <EmptyState icon={Building2} title="No bank accounts" subtitle="Add a bank account to track balances, transfers, and reconcile with cash." />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {accounts.map((a) => (
                    <Card key={a.id} className={cn(!a.isActive && "opacity-70")}>
                      <CardContent className="p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-brand/10 text-brand shrink-0">
                              <Landmark className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-sm truncate">{a.bankName}</div>
                              <div className="text-[10px] text-muted-foreground font-mono">
                                ····{a.accountNumber.slice(-4)}
                              </div>
                            </div>
                          </div>
                          <Badge variant="outline" className={cn("text-[10px] capitalize", a.isActive ? "bg-green-50 text-green-700" : "bg-gray-50 text-gray-600")}>
                            {a.accountType}
                          </Badge>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t">
                          <div>
                            <div className="text-[10px] text-muted-foreground">Current Balance</div>
                            <div className="font-bold text-brand">{formatINR(a.currentBalance)}</div>
                          </div>
                          {a.ifsc && <div className="text-[10px] text-muted-foreground">IFSC: {a.ifsc}</div>}
                        </div>
                        <Button size="sm" variant="ghost" className="w-full text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => handleDeleteAccount(a)}>
                          <Trash2 className="w-3 h-3 mr-1" /> Remove Account
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Recent transactions */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <History className="w-4 h-4 text-brand" /> Recent Transactions
              </CardTitle>
            </CardHeader>
            <CardContent>
              {transactions.length === 0 ? (
                <div className="text-sm text-muted-foreground p-4 text-center">
                  No transactions yet. Bank transfers, expense payments, and supplier bill payments appear here.
                </div>
              ) : (
                <div className="border rounded-md max-h-96 overflow-y-auto scroll-thin">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead>Flow</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {transactions.map((t) => {
                        const isIn = t.type === "in"
                        const isOut = t.type === "out"
                        const isTransfer = t.type === "transfer"
                        const Icon = isTransfer ? ArrowLeftRight : isIn ? ArrowDownLeft : ArrowUpRight
                        const fromLabel = t.fromAccount?.bankName || (t.fromAccountId ? "Bank" : "Cash")
                        const toLabel = t.toAccount?.bankName || (t.toAccountId === "cash" || !t.toAccountId ? "Cash" : "Bank")
                        return (
                          <TableRow key={t.id}>
                            <TableCell className="text-xs whitespace-nowrap">{formatDateTime(t.createdAt)}</TableCell>
                            <TableCell>
                              <Badge className={cn("text-[10px]",
                                isIn ? "bg-green-100 text-green-700" :
                                  isOut ? "bg-red-100 text-red-700" :
                                    "bg-amber-100 text-amber-700"
                              )}>
                                <Icon className="w-3 h-3 mr-0.5" />
                                {t.type}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs truncate max-w-[200px]">{t.description || "—"}</TableCell>
                            <TableCell className={cn("text-right font-medium",
                              isIn ? "text-green-700" : isOut ? "text-red-600" : "text-amber-700"
                            )}>
                              {isIn ? "+" : isOut ? "−" : ""}{formatINR(t.amount)}
                            </TableCell>
                            <TableCell className="text-[10px] text-muted-foreground">
                              {fromLabel} → {toLabel}
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {showAddAccount && (
        <BankAccountFormDialog
          open={showAddAccount}
          onOpenChange={setShowAddAccount}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
      {showTransfer && (
        <TransferFundsDialog
          open={showTransfer}
          onOpenChange={setShowTransfer}
          accounts={accounts.filter(a => a.isActive)}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
    </div>
  )
}

function BankAccountFormDialog({
  open, onOpenChange, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    bankName: "",
    accountNumber: "",
    accountType: "savings",
    branch: "",
    ifsc: "",
    openingBalance: "0",
  })

  const handleSave = async () => {
    if (!form.bankName.trim()) {
      toast.error("Bank name is required")
      return
    }
    if (!form.accountNumber.trim()) {
      toast.error("Account number is required")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/bank-accounts`, {
        bankName: form.bankName.trim(),
        accountNumber: form.accountNumber.trim(),
        accountType: form.accountType,
        branch: form.branch || null,
        ifsc: form.ifsc || null,
        openingBalance: Number(form.openingBalance) || 0,
      })
      toast.success("Bank account added")
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to add account")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Bank Account</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3 py-2">
          <div className="col-span-2">
            <Label className="text-xs">Bank Name *</Label>
            <Input value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} placeholder="e.g. HDFC Bank" />
          </div>
          <div className="col-span-2">
            <Label className="text-xs">Account Number *</Label>
            <Input value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} placeholder="1234567890123" />
          </div>
          <div>
            <Label className="text-xs">Account Type</Label>
            <Select value={form.accountType} onValueChange={(v) => setForm({ ...form, accountType: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="savings">Savings</SelectItem>
                <SelectItem value="current">Current</SelectItem>
                <SelectItem value="od">Overdraft (OD)</SelectItem>
                <SelectItem value="merchant">Merchant Account</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Opening Balance ₹</Label>
            <Input type="number" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Branch (optional)</Label>
            <Input value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })} placeholder="Andheri West" />
          </div>
          <div>
            <Label className="text-xs">IFSC Code (optional)</Label>
            <Input value={form.ifsc} onChange={(e) => setForm({ ...form, ifsc: e.target.value })} placeholder="HDFC0001234" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            Add Account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TransferFundsDialog({
  open, onOpenChange, accounts, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  accounts: BankAccount[]
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    fromAccountId: "",
    toAccountId: "",
    amount: "",
    description: "",
  })

  const handleSave = async () => {
    if (!form.fromAccountId || !form.toAccountId) {
      toast.error("Select both source and destination accounts")
      return
    }
    if (form.fromAccountId === form.toAccountId) {
      toast.error("Source and destination must be different")
      return
    }
    const amt = Number(form.amount)
    if (!amt || amt <= 0) {
      toast.error("Enter a valid amount")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/bank-accounts/transfer`, {
        fromAccountId: form.fromAccountId,
        toAccountId: form.toAccountId,
        amount: amt,
        description: form.description || null,
      })
      toast.success("Transfer recorded")
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to record transfer")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Transfer Funds</DialogTitle>
          <DialogDescription>Move money between bank accounts. Atomic — both legs succeed or fail together.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label className="text-xs">From Account *</Label>
            <Select value={form.fromAccountId} onValueChange={(v) => setForm({ ...form, fromAccountId: v })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Source account" /></SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.bankName} ····{a.accountNumber.slice(-4)} ({formatINR(a.currentBalance)})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">To Account *</Label>
            <Select value={form.toAccountId} onValueChange={(v) => setForm({ ...form, toAccountId: v })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Destination account" /></SelectTrigger>
              <SelectContent>
                {accounts.filter(a => a.id !== form.fromAccountId).map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.bankName} ····{a.accountNumber.slice(-4)} ({formatINR(a.currentBalance)})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Amount ₹ *</Label>
            <Input type="number" step="0.01" min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0.00" />
          </div>
          <div>
            <Label className="text-xs">Description (optional)</Label>
            <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="e.g. Cash deposit to HDFC" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ArrowLeftRight className="w-3.5 h-3.5 mr-1" />}
            Transfer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 15: SUPPLIER BILLS (gap-fix — BizzAI gap #1)
// ═══════════════════════════════════════════════════════════════════════════

function billPaymentStatusBadge(s: string): { label: string; color: string } {
  switch (s) {
    case "paid": return { label: "Paid", color: "bg-green-100 text-green-700" }
    case "partial": return { label: "Partial", color: "bg-amber-100 text-amber-700" }
    case "unpaid": return { label: "Unpaid", color: "bg-red-100 text-red-700" }
    default: return { label: s, color: "bg-gray-100 text-gray-700" }
  }
}

function agingBucketBadge(bucket: string): { label: string; color: string } {
  switch (bucket) {
    case "Not Due": return { label: "Not Due", color: "bg-green-100 text-green-700" }
    case "Due Today": return { label: "Due Today", color: "bg-amber-100 text-amber-700" }
    case "1-30 Days": return { label: "1-30d", color: "bg-orange-100 text-orange-700" }
    case "31-60 Days": return { label: "31-60d", color: "bg-red-100 text-red-700" }
    case "60+ Days": return { label: "60+d", color: "bg-red-200 text-red-800" }
    default: return { label: bucket || "?", color: "bg-gray-100 text-gray-700" }
  }
}

function KiranaSupplierBillsView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [bills, setBills] = useState<SupplierBill[]>([])
  const [aging, setAging] = useState<{ buckets: BillAgingBucket[]; totalOutstanding: number; totalCount: number } | null>(null)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [payingBill, setPayingBill] = useState<SupplierBill | null>(null)
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([])

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<{ bills: SupplierBill[] } | SupplierBill[]>(`/api/v1/kirana/bills?limit=100`).catch(() => null),
      api.get<{ buckets: BillAgingBucket[]; totalOutstanding: number; totalCount: number }>(`/api/v1/kirana/bills/aging`).catch(() => null),
      api.get<{ suppliers: Supplier[] }>(`/api/v1/kirana/suppliers?limit=100`).catch(() => null),
      api.get<{ bankAccounts: BankAccount[] } | BankAccount[]>(`/api/v1/kirana/bank-accounts`).catch(() => null),
    ]).then(([b, ag, s, ba]) => {
      if (b) {
        if (Array.isArray(b)) setBills(b)
        else setBills(b.bills || [])
      }
      if (ag) setAging(ag)
      if (s?.suppliers) setSuppliers(s.suppliers)
      if (ba) {
        if (Array.isArray(ba)) setBankAccounts(ba)
        else setBankAccounts(ba.bankAccounts || [])
      }
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  // Compute aging bucket for a bill client-side based on dueDate.
  const computeBucket = (bill: SupplierBill): string => {
    if (bill.paymentStatus === "paid") return "Not Due"
    if (!bill.dueDate) return "Not Due"
    const due = new Date(bill.dueDate)
    const now = new Date()
    const diffMs = now.getTime() - due.getTime()
    if (diffMs < 0) {
      // Future-dated — not yet due
      return "Not Due"
    }
    const days = Math.floor(diffMs / (1000 * 60 * 60 * 24))
    if (days === 0) return "Due Today"
    if (days <= 30) return "1-30 Days"
    if (days <= 60) return "31-60 Days"
    return "60+ Days"
  }

  return (
    <div className="space-y-4">
      {/* Aging summary card */}
      {aging && aging.buckets.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/30">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-700" /> Outstanding Aging
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
              {aging.buckets.map((b) => {
                const badge = agingBucketBadge(b.bucket)
                return (
                  <div key={b.bucket} className="p-2 bg-white rounded border">
                    <Badge className={cn("text-[10px] mb-1", badge.color)}>{badge.label}</Badge>
                    <div className="text-sm font-bold">{formatINR(b.totalOutstanding ?? 0)}</div>
                    <div className="text-[10px] text-muted-foreground">{b.count} bill{b.count === 1 ? "" : "s"}</div>
                  </div>
                )
              })}
            </div>
            <div className="mt-2 text-xs text-muted-foreground">
              Total outstanding: <span className="font-bold text-red-700">{formatINR(aging.totalOutstanding)}</span> across {aging.totalCount} unpaid bill{aging.totalCount === 1 ? "" : "s"}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4 flex items-center justify-between gap-2 flex-wrap">
          <div className="text-sm text-muted-foreground">{bills.length} bill{bills.length === 1 ? "" : "s"} recorded</div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Reload</Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowAdd(true)}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Bill
            </Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <LoadingBlock label="Loading bills…" />
      ) : bills.length === 0 ? (
        <EmptyState icon={FilePlus} title="No supplier bills yet" subtitle="Record your first supplier bill — GST split, aging, and payment tracking are automatic." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="border rounded-md max-h-[28rem] overflow-y-auto scroll-thin">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Bill No</TableHead>
                    <TableHead>Supplier</TableHead>
                    <TableHead>Bill Date</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Aging</TableHead>
                    <TableHead className="text-center">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bills.map((b) => {
                    const ps = billPaymentStatusBadge(b.paymentStatus)
                    const bucket = computeBucket(b)
                    const ab = agingBucketBadge(bucket)
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="text-xs font-medium">{b.billNo}</TableCell>
                        <TableCell className="text-sm">{b.supplier?.businessName || b.supplierName || "—"}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{formatDate(b.billDate)}</TableCell>
                        <TableCell className="text-right text-sm font-medium">{formatINR(b.totalAmount)}</TableCell>
                        <TableCell className={cn("text-right text-sm font-medium", b.outstandingAmount > 0 ? "text-red-600" : "text-green-700")}>
                          {formatINR(b.outstandingAmount)}
                        </TableCell>
                        <TableCell>
                          <Badge className={cn("text-[10px]", ps.color)}>{ps.label}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={cn("text-[10px]", ab.color)}>{ab.label}</Badge>
                        </TableCell>
                        <TableCell className="text-center">
                          {b.outstandingAmount > 0 ? (
                            <Button size="sm" variant="outline" onClick={() => setPayingBill(b)}>
                              <IndianRupee className="w-3.5 h-3.5 mr-1" /> Pay
                            </Button>
                          ) : (
                            <Badge variant="outline" className="text-[10px] bg-green-50 text-green-700">Settled</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {showAdd && (
        <SupplierBillFormDialog
          open={showAdd}
          onOpenChange={setShowAdd}
          suppliers={suppliers}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
      {payingBill && (
        <BillPaymentDialog
          open={!!payingBill}
          onOpenChange={(v) => !v && setPayingBill(null)}
          bill={payingBill}
          bankAccounts={bankAccounts}
          onSaved={() => { load(); onRefresh() }}
        />
      )}
    </div>
  )
}

function SupplierBillFormDialog({
  open, onOpenChange, suppliers, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  suppliers: Supplier[]
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    supplierId: "",
    supplierInvoiceNo: "",
    billDate: new Date().toISOString().split("T")[0],
    dueDate: "",
    buyerState: "",
    notes: "",
  })
  // Line items editor — simple table with name/qty/price/gstRate.
  const [items, setItems] = useState<Array<{ name: string; quantity: string; unitPrice: string; gstRate: string }>>([
    { name: "", quantity: "1", unitPrice: "0", gstRate: "0" },
  ])
  const [shippingCharges, setShippingCharges] = useState("0")
  const [billDiscount, setBillDiscount] = useState("0")

  // Compute totals (client preview — server is authoritative).
  const subtotal = items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0), 0)
  const taxAmount = items.reduce((s, it) => {
    const lineTotal = (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)
    return s + lineTotal * (Number(it.gstRate) || 0) / 100
  }, 0)
  const grandTotal = Math.max(0, subtotal + taxAmount + (Number(shippingCharges) || 0) - (Number(billDiscount) || 0))

  const handleAddItem = () => {
    setItems([...items, { name: "", quantity: "1", unitPrice: "0", gstRate: "0" }])
  }
  const handleRemoveItem = (idx: number) => {
    setItems(items.filter((_, i) => i !== idx))
  }
  const handleItemChange = (idx: number, field: "name" | "quantity" | "unitPrice" | "gstRate", value: string) => {
    setItems(items.map((it, i) => i === idx ? { ...it, [field]: value } : it))
  }

  const handleSave = async () => {
    if (items.length === 0) {
      toast.error("Add at least one line item")
      return
    }
    if (items.some(it => !it.name.trim() || Number(it.quantity) <= 0)) {
      toast.error("Each line item needs a name and quantity > 0")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/bills`, {
        supplierId: form.supplierId || null,
        supplierInvoiceNo: form.supplierInvoiceNo || null,
        billDate: new Date(form.billDate).toISOString(),
        dueDate: form.dueDate ? new Date(form.dueDate).toISOString() : null,
        items: items.map((it) => ({
          name: it.name.trim(),
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice) || 0,
          gstRate: Number(it.gstRate) || 0,
        })),
        shippingCharges: Number(shippingCharges) || 0,
        billDiscount: Number(billDiscount) || 0,
        buyerState: form.buyerState || null,
        notes: form.notes || null,
      })
      toast.success("Supplier bill recorded")
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to record bill")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record Supplier Bill</DialogTitle>
          <DialogDescription>GST split (CGST/SGST/IGST) is auto-computed from supplier vs buyer state.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 py-2">
          <div>
            <Label className="text-xs">Supplier (optional)</Label>
            <Select value={form.supplierId} onValueChange={(v) => setForm({ ...form, supplierId: v })}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Select supplier" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">Walk-in / unknown</SelectItem>
                {suppliers.map((s) => <SelectItem key={s.id} value={s.id}>{s.businessName}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Supplier Invoice No.</Label>
            <Input value={form.supplierInvoiceNo} onChange={(e) => setForm({ ...form, supplierInvoiceNo: e.target.value })} placeholder="Supplier's own bill no." />
          </div>
          <div>
            <Label className="text-xs">Bill Date</Label>
            <Input type="date" value={form.billDate} onChange={(e) => setForm({ ...form, billDate: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Due Date (optional)</Label>
            <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Buyer State (for GST split)</Label>
            <Input value={form.buyerState} onChange={(e) => setForm({ ...form, buyerState: e.target.value })} placeholder="e.g. Maharashtra" list="buyer-states" />
            <datalist id="buyer-states">
              {["Maharashtra", "Karnataka", "Delhi", "Tamil Nadu", "Telangana", "Gujarat", "Rajasthan", "West Bengal", "Uttar Pradesh", "Kerala"].map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div>
            <Label className="text-xs">Notes (optional)</Label>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Internal note" />
          </div>
        </div>

        {/* Line items */}
        <div className="border rounded-lg">
          <div className="grid grid-cols-12 gap-2 p-2 bg-muted/40 text-[10px] font-medium text-muted-foreground">
            <div className="col-span-5">Item Name</div>
            <div className="col-span-2 text-right">Qty</div>
            <div className="col-span-2 text-right">Unit Price ₹</div>
            <div className="col-span-2 text-right">GST %</div>
            <div className="col-span-1"></div>
          </div>
          <div className="max-h-60 overflow-y-auto scroll-thin divide-y">
            {items.map((it, i) => (
              <div key={i} className="grid grid-cols-12 gap-2 p-2 items-center">
                <Input className="col-span-5 h-8 text-xs" value={it.name} onChange={(e) => handleItemChange(i, "name", e.target.value)} placeholder="Item name" />
                <Input className="col-span-2 h-8 text-xs text-right" type="number" min="0" step="0.01" value={it.quantity} onChange={(e) => handleItemChange(i, "quantity", e.target.value)} />
                <Input className="col-span-2 h-8 text-xs text-right" type="number" min="0" step="0.01" value={it.unitPrice} onChange={(e) => handleItemChange(i, "unitPrice", e.target.value)} />
                <Select value={it.gstRate} onValueChange={(v) => handleItemChange(i, "gstRate", v)}>
                  <SelectTrigger className="col-span-2 h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["0", "5", "12", "18", "28"].map((r) => <SelectItem key={r} value={r}>{r}%</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button size="sm" variant="ghost" className="col-span-1 h-8 w-8 p-0 text-red-600" onClick={() => handleRemoveItem(i)}>
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
          <div className="p-2 border-t">
            <Button size="sm" variant="outline" onClick={handleAddItem}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Add Line Item
            </Button>
          </div>
        </div>

        {/* Charges + totals */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label className="text-xs">Shipping Charges ₹</Label>
            <Input type="number" step="0.01" value={shippingCharges} onChange={(e) => setShippingCharges(e.target.value)} />
          </div>
          <div>
            <Label className="text-xs">Bill Discount ₹</Label>
            <Input type="number" step="0.01" value={billDiscount} onChange={(e) => setBillDiscount(e.target.value)} />
          </div>
        </div>
        <div className="p-3 bg-brand/5 rounded-lg border border-brand/20 space-y-1 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{formatINR(subtotal)}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Tax (preview)</span><span>{formatINR(taxAmount)}</span></div>
          <div className="flex justify-between font-bold text-brand"><span>Grand Total (preview)</span><span>{formatINR(grandTotal)}</span></div>
          <div className="text-[10px] text-muted-foreground">Server computes the authoritative GST split (CGST+SGST intra-state, IGST inter-state).</div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Save className="w-3.5 h-3.5 mr-1" />}
            Record Bill
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function BillPaymentDialog({
  open, onOpenChange, bill, bankAccounts, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  bill: SupplierBill
  bankAccounts: BankAccount[]
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    amount: bill.outstandingAmount.toString(),
    paymentMode: "bank_transfer",
    bankAccountId: "",
    reference: "",
    paymentDate: new Date().toISOString().split("T")[0],
  })

  useEffect(() => {
    setForm({
      amount: bill.outstandingAmount.toString(),
      paymentMode: "bank_transfer",
      bankAccountId: "",
      reference: "",
      paymentDate: new Date().toISOString().split("T")[0],
    })
  }, [bill])

  const handleSave = async () => {
    const amt = Number(form.amount)
    if (!amt || amt <= 0) {
      toast.error("Enter a valid payment amount")
      return
    }
    if (amt > bill.outstandingAmount) {
      toast.error(`Amount exceeds outstanding of ${formatINR(bill.outstandingAmount)}`)
      return
    }
    if (form.paymentMode === "bank_transfer" && !form.bankAccountId) {
      toast.error("Bank transfer requires a bank account")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/kirana/bills/${bill.id}/payment`, {
        amount: amt,
        paymentMode: form.paymentMode,
        bankAccountId: form.paymentMode === "bank_transfer" ? form.bankAccountId : null,
        reference: form.reference || null,
        paymentDate: new Date(form.paymentDate).toISOString(),
      })
      toast.success("Payment recorded")
      onOpenChange(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message || "Failed to record payment")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record Payment — {bill.billNo}</DialogTitle>
          <DialogDescription>
            Outstanding: <span className="font-bold text-red-600">{formatINR(bill.outstandingAmount)}</span> · Supplier: {bill.supplier?.businessName || bill.supplierName || "—"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div>
            <Label className="text-xs">Amount ₹ * (max {formatINR(bill.outstandingAmount)})</Label>
            <Input type="number" step="0.01" min="0" max={bill.outstandingAmount} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div>
            <Label className="text-xs">Payment Mode</Label>
            <Select value={form.paymentMode} onValueChange={(v) => setForm({ ...form, paymentMode: v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="upi">UPI</SelectItem>
                <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                <SelectItem value="cheque">Cheque</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {form.paymentMode === "bank_transfer" && (
            <div>
              <Label className="text-xs">Bank Account *</Label>
              <Select value={form.bankAccountId} onValueChange={(v) => setForm({ ...form, bankAccountId: v })}>
                <SelectTrigger className="w-full"><SelectValue placeholder="Select account" /></SelectTrigger>
                <SelectContent>
                  {bankAccounts.filter(a => a.isActive).map((a) => (
                    <SelectItem key={a.id} value={a.id}>{a.bankName} ····{a.accountNumber.slice(-4)} ({formatINR(a.currentBalance)})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div>
            <Label className="text-xs">Reference (UPI ID / Cheque no.)</Label>
            <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Optional" />
          </div>
          <div>
            <Label className="text-xs">Payment Date</Label>
            <Input type="date" value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
            Record Payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// Shared small components
// ═══════════════════════════════════════════════════════════════════════════

function LoadingBlock({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center py-12 text-sm text-muted-foreground">
      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
      {label}
    </div>
  )
}

function EmptyState({
  icon: Icon, title, subtitle,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  subtitle?: string
}) {
  return (
    <div className="text-center py-12 space-y-2">
      <Icon className="w-10 h-10 mx-auto text-muted-foreground/40" />
      <div className="font-medium text-sm">{title}</div>
      {subtitle && <div className="text-xs text-muted-foreground max-w-md mx-auto">{subtitle}</div>}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW 16: DELIVERIES (Porter Live Tracking)
// ═══════════════════════════════════════════════════════════════════════════

interface DeliveryRow {
  id: string
  tenantId: string
  orderInvoiceNumber: string
  orderEventId: string | null
  porterOrderId: string | null
  status: string
  vehicleType: string
  fare: number
  eta: number
  pickupEta: number
  pickupLat: number
  pickupLng: number
  pickupAddress: string
  dropLat: number
  dropLng: number
  dropAddress: string
  customerName: string | null
  customerPhone: string | null
  riderName: string | null
  riderPhone: string | null
  riderLat: number | null
  riderLng: number | null
  trackingUrl: string | null
  porterRequestedAt: string | null
  riderAssignedAt: string | null
  riderStartedAt: string | null
  pickedUpAt: string | null
  enRouteAt: string | null
  deliveredAt: string | null
  cancelledAt: string | null
  statusHistory: string
  createdAt: string
  updatedAt: string
}

function deliveryStatusBadge(s: string): { label: string; color: string } {
  switch (s) {
    case "created": return { label: "Requested", color: "bg-blue-100 text-blue-700" }
    case "assigned": return { label: "Rider Assigned", color: "bg-purple-100 text-purple-700" }
    case "picked_up": return { label: "Picked Up", color: "bg-amber-100 text-amber-700" }
    case "en_route": return { label: "En Route", color: "bg-green-100 text-green-700" }
    case "delivered": return { label: "Delivered", color: "bg-emerald-600 text-white" }
    case "cancelled": return { label: "Cancelled", color: "bg-red-100 text-red-700" }
    default: return { label: s, color: "bg-gray-100 text-gray-700" }
  }
}

function KiranaDeliveriesView({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<"active" | "delivered" | "cancelled" | "all">("active")
  const [porterConfig, setPorterConfig] = useState<{ configured: boolean; devMode: boolean } | null>(null)
  const { deliveries: liveDeliveries, connected } = useTenantDeliveries(me.tenant.id)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ deliveries: DeliveryRow[]; count: number }>(`/api/v1/delivery/list?status=${filter}&limit=50`)
      .then((r) => {
        setDeliveries(r.deliveries || [])
      })
      .catch((e) => toast.error(e.message || "Failed to load deliveries"))
      .finally(() => setLoading(false))
  }, [filter])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    api.get<{ config: { configured: boolean; devMode: boolean } }>(`/api/v1/delivery/config`)
      .then((r) => setPorterConfig(r.config))
      .catch(() => {})
  }, [])

  // Merge live updates into the list
  const mergedDeliveries = useMemo(() => {
    if (!liveDeliveries || liveDeliveries.length === 0) return deliveries
    const liveMap = new Map(liveDeliveries.map((d) => [d.id, d] as const))
    const result: DeliveryRow[] = []
    const seen = new Set<string>()
    for (const live of liveDeliveries) {
      // Include only if matches filter
      const matchesFilter =
        filter === "all" ||
        (filter === "active" && ["created", "assigned", "picked_up", "en_route"].includes(live.status)) ||
        (filter === "delivered" && live.status === "delivered") ||
        (filter === "cancelled" && live.status === "cancelled")
      if (matchesFilter) {
        result.push(live as DeliveryRow)
        seen.add(live.id)
      }
    }
    for (const d of deliveries) {
      if (!seen.has(d.id)) result.push(d)
    }
    // Sort: active first (by createdAt desc), then delivered/cancelled
    return result.sort((a, b) => {
      const aActive = ["created", "assigned", "picked_up", "en_route"].includes(a.status) ? 0 : 1
      const bActive = ["created", "assigned", "picked_up", "en_route"].includes(b.status) ? 0 : 1
      if (aActive !== bActive) return aActive - bActive
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
  }, [deliveries, liveDeliveries, filter])

  const selected = mergedDeliveries.find((d) => d.id === selectedId) || null

  return (
    <div className="space-y-4">
      {/* Header + Porter status */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Bike className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium flex items-center gap-2">
                Deliveries — Porter Enterprise
                <span className={cn(
                  "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium",
                  connected ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                )}>
                  <span className={cn("inline-block w-1.5 h-1.5 rounded-full", connected ? "bg-green-500 animate-pulse" : "bg-amber-500")} />
                  {connected ? "Live" : "Reconnecting"}
                </span>
              </div>
              <div className="text-sm text-muted-foreground">
                Auto-triggered when AI confirms an order with delivery address · Porter ETA + rider location streamed live
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {porterConfig && (
              <Badge variant="outline" className={porterConfig.configured ? "bg-green-50 text-green-700 border-green-200" : "bg-amber-50 text-amber-700 border-amber-200"}>
                {porterConfig.configured ? "Porter API: Connected" : porterConfig.devMode ? "Porter Dev Mode (Simulator)" : "Not configured"}
              </Badge>
            )}
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Filter tabs */}
      <div className="flex gap-2">
        {(["active", "delivered", "cancelled", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn(
              "px-3 py-1.5 rounded-lg text-sm font-medium transition-colors capitalize",
              filter === f ? "bg-brand text-brand-foreground" : "bg-secondary text-muted-foreground hover:bg-accent"
            )}
          >
            {f}
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-5 gap-4">
        {/* Left: deliveries list */}
        <div className="lg:col-span-2 space-y-3">
          {loading ? (
            <Card><CardContent className="p-6 text-center text-muted-foreground text-sm">Loading deliveries…</CardContent></Card>
          ) : mergedDeliveries.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center space-y-3">
                <Bike className="w-10 h-10 mx-auto text-muted-foreground/40" />
                <div className="text-sm font-medium">No {filter !== "all" ? filter : ""} deliveries</div>
                <div className="text-xs text-muted-foreground">
                  Place an order via AI Assistant with a delivery address to see it appear here automatically.
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2 max-h-[calc(100vh-340px)] overflow-y-auto scroll-thin pr-1">
              {mergedDeliveries.map((d) => {
                const badge = deliveryStatusBadge(d.status)
                const VehicleIcon = d.vehicleType === "tempo" ? Truck : d.vehicleType === "three_wheeler" ? Truck : Bike
                const isSelected = selectedId === d.id
                return (
                  <button
                    key={d.id}
                    onClick={() => setSelectedId(d.id)}
                    className={cn(
                      "w-full text-left p-3 rounded-xl border transition-all",
                      isSelected ? "border-brand bg-brand/5 shadow-sm" : "border-border bg-card hover:border-brand/40 hover:bg-accent/30"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2">
                        <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-muted">
                          <VehicleIcon className="w-4 h-4 text-brand" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold">{d.orderInvoiceNumber}</div>
                          <div className="text-xs text-muted-foreground">{relativeTime(d.createdAt)}</div>
                        </div>
                      </div>
                      <span className={cn("px-2 py-0.5 rounded-full text-[10px] font-medium", badge.color)}>{badge.label}</span>
                    </div>
                    <div className="text-xs text-muted-foreground line-clamp-1">→ {d.dropAddress}</div>
                    <div className="flex items-center justify-between mt-2 text-xs">
                      <div className="flex items-center gap-3">
                        {d.customerName && <span className="text-muted-foreground">👤 {d.customerName}</span>}
                        {d.riderName && <span className="text-muted-foreground">🛵 {d.riderName}</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        {(["created", "assigned"].includes(d.status)) && (
                          <span className="text-amber-700 font-medium">Pickup: {d.pickupEta}m</span>
                        )}
                        {(["picked_up", "en_route"].includes(d.status)) && (
                          <span className="text-green-700 font-medium">Drop: {d.eta}m</span>
                        )}
                        <span className="text-muted-foreground">₹{d.fare}</span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Right: selected delivery detail with live map */}
        <div className="lg:col-span-3">
          {selected ? (
            <KiranaDeliveryDetail
              key={selected.id}
              delivery={selected}
              onAdvance={async (to) => {
                try {
                  await api.post(`/api/v1/delivery/simulate-advance`, { deliveryId: selected.id, to })
                  toast.success(`Simulation advanced to ${to}`)
                  load()
                } catch (e: any) {
                  toast.error(e.message || "Failed to advance simulation")
                }
              }}
              onCancel={async () => {
                if (!confirm("Cancel this delivery? This will refund the customer.")) return
                try {
                  await api.post(`/api/v1/delivery/cancel`, { deliveryId: selected.id })
                  toast.success("Delivery cancelled")
                  setSelectedId(null)
                  load()
                  onRefresh()
                } catch (e: any) {
                  toast.error(e.message || "Failed to cancel delivery")
                }
              }}
            />
          ) : (
            <Card>
              <CardContent className="p-12 text-center space-y-3">
                <MapPin className="w-12 h-12 mx-auto text-muted-foreground/30" />
                <div className="text-sm font-medium">Select a delivery to see live tracking</div>
                <div className="text-xs text-muted-foreground">
                  Live map updates every 5 seconds. The rider icon animates from store → customer in real time.
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

function KiranaDeliveryDetail({
  delivery, onAdvance, onCancel,
}: {
  delivery: DeliveryRow
  onAdvance: (to: "picked_up" | "en_route" | "delivered") => Promise<void>
  onCancel: () => Promise<void>
}) {
  const [showCustomerTracker, setShowCustomerTracker] = useState(false)
  const [advancing, setAdvancing] = useState<string | null>(null)
  const badge = deliveryStatusBadge(delivery.status)
  const isActive = ["created", "assigned", "picked_up", "en_route"].includes(delivery.status)
  const history: Array<{ status: string; at: string; note?: string }> = (() => {
    try { return JSON.parse(delivery.statusHistory || "[]") } catch { return [] }
  })()

  const handleAdvance = async (to: "picked_up" | "en_route" | "delivered") => {
    setAdvancing(to)
    try { await onAdvance(to) } finally { setAdvancing(null) }
  }

  return (
    <div className="space-y-3">
      {/* Header */}
      <Card className="border-brand/30">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <div className="text-base font-semibold">{delivery.orderInvoiceNumber}</div>
              <div className="text-xs text-muted-foreground">
                Porter Order: <code className="text-foreground bg-muted px-1 rounded text-[10px]">{delivery.porterOrderId || "—"}</code>
              </div>
            </div>
            <span className={cn("px-2.5 py-1 rounded-full text-xs font-medium", badge.color)}>{badge.label}</span>
          </div>

          {/* Live ETA cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-center">
              <Clock className="w-4 h-4 mx-auto mb-0.5 text-amber-600" />
              <div className="text-[10px] text-muted-foreground uppercase">Pickup ETA</div>
              <div className="text-sm font-bold text-amber-700">{delivery.pickupEta}m</div>
            </div>
            <div className="p-2 rounded-lg bg-green-50 border border-green-200 text-center">
              <Clock className="w-4 h-4 mx-auto mb-0.5 text-green-600" />
              <div className="text-[10px] text-muted-foreground uppercase">Drop ETA</div>
              <div className="text-sm font-bold text-green-700">{delivery.eta}m</div>
            </div>
            <div className="p-2 rounded-lg bg-muted/30 text-center">
              <IndianRupee className="w-4 h-4 mx-auto mb-0.5 text-muted-foreground" />
              <div className="text-[10px] text-muted-foreground uppercase">Fare</div>
              <div className="text-sm font-bold">₹{delivery.fare}</div>
            </div>
            <div className="p-2 rounded-lg bg-muted/30 text-center">
              <Bike className="w-4 h-4 mx-auto mb-0.5 text-muted-foreground" />
              <div className="text-[10px] text-muted-foreground uppercase">Vehicle</div>
              <div className="text-sm font-bold capitalize">{delivery.vehicleType.replace(/_/g, " ")}</div>
            </div>
          </div>

          {/* Rider info */}
          {delivery.riderName && (
            <div className="flex items-center gap-2 p-2 rounded-lg bg-muted/30">
              <div className="w-9 h-9 rounded-full bg-green-500 flex items-center justify-center text-white text-sm font-bold">
                {delivery.riderName.charAt(0)}
              </div>
              <div className="flex-1">
                <div className="text-sm font-medium">{delivery.riderName}</div>
                <div className="text-xs text-muted-foreground">Delivery partner</div>
              </div>
              {delivery.riderPhone && (
                <a href={`tel:${delivery.riderPhone}`} className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center text-green-600 hover:bg-green-200 transition-colors">
                  <Phone className="w-4 h-4" />
                </a>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Live map */}
      <Card>
        <CardContent className="p-0">
          <LiveDeliveryMap
            pickupLat={delivery.pickupLat}
            pickupLng={delivery.pickupLng}
            pickupAddress={delivery.pickupAddress}
            pickupLabel="Store"
            dropLat={delivery.dropLat}
            dropLng={delivery.dropLng}
            dropAddress={delivery.dropAddress}
            riderLat={delivery.riderLat}
            riderLng={delivery.riderLng}
            riderName={delivery.riderName}
            status={delivery.status}
            pickupEta={delivery.pickupEta}
            dropEta={delivery.eta}
            height="380px"
          />
        </CardContent>
      </Card>

      {/* Addresses */}
      <div className="grid sm:grid-cols-2 gap-2">
        <Card><CardContent className="p-3 flex gap-2 items-start">
          <MapPin className="w-4 h-4 text-brand shrink-0 mt-0.5" />
          <div><div className="text-[10px] text-muted-foreground uppercase">Pickup</div><div className="text-xs font-medium">{delivery.pickupAddress}</div></div>
        </CardContent></Card>
        <Card><CardContent className="p-3 flex gap-2 items-start">
          <Home className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
          <div><div className="text-[10px] text-muted-foreground uppercase">Drop</div><div className="text-xs font-medium">{delivery.dropAddress}</div>{delivery.customerName && <div className="text-[10px] text-muted-foreground">{delivery.customerName} {delivery.customerPhone && `· ${delivery.customerPhone}`}</div>}</div>
        </CardContent></Card>
      </div>

      {/* Timeline */}
      {history.length > 0 && (
        <Card>
          <CardHeader className="pb-2 pt-3"><CardTitle className="text-xs flex items-center gap-1.5"><History className="w-3.5 h-3.5" /> Timeline</CardTitle></CardHeader>
          <CardContent className="pt-0 space-y-1.5 max-h-48 overflow-y-auto scroll-thin">
            {history.slice().reverse().map((h, i) => (
              <div key={i} className="flex items-center gap-2 text-xs">
                <div className={cn("w-2 h-2 rounded-full shrink-0", deliveryStatusBadge(h.status).color.split(" ")[0])} />
                <span className="font-medium capitalize">{h.status.replace(/_/g, " ")}</span>
                <span className="text-muted-foreground ml-auto">{formatDateTime(h.at)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Dev-mode simulate controls */}
      {isActive && (
        <Card className="border-dashed border-amber-300 bg-amber-50/30">
          <CardContent className="p-3 space-y-2">
            <div className="text-xs font-medium text-amber-700 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3" /> Dev Simulation Controls
            </div>
            <div className="text-[10px] text-muted-foreground">
              Porter Dev Mode is active. Use these to fast-forward the simulation for testing.
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["picked_up", "en_route", "delivered"] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="outline"
                  disabled={advancing === s}
                  onClick={() => handleAdvance(s)}
                  className="text-xs h-7"
                >
                  {advancing === s ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
                  Advance to {s.replace(/_/g, " ")}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Customer preview + cancel */}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setShowCustomerTracker(!showCustomerTracker)}>
          <Eye className="w-3.5 h-3.5 mr-1" /> {showCustomerTracker ? "Hide" : "Preview"} Customer View
        </Button>
        {delivery.trackingUrl && (
          <a href={delivery.trackingUrl} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" size="sm"><ExternalLink className="w-3.5 h-3.5 mr-1" /> Track on Porter</Button>
          </a>
        )}
        {isActive && (
          <Button variant="outline" size="sm" className="text-red-600 border-red-200 hover:bg-red-50 ml-auto" onClick={onCancel}>
            <X className="w-3.5 h-3.5 mr-1" /> Cancel Delivery
          </Button>
        )}
      </div>

      {/* Customer-facing tracker (preview) */}
      {showCustomerTracker && (
        <div className="border-t pt-3">
          <div className="text-xs font-medium text-muted-foreground mb-2">Customer Live Tracking (what the customer sees):</div>
          <CustomerLiveTracker deliveryId={delivery.id} />
        </div>
      )}
    </div>
  )
}
