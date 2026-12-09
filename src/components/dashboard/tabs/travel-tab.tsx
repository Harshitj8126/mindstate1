"use client"

import { useEffect, useState } from "react"
import {
  Plane, MapPin, Calendar, Users, Plus, Trash2, Pencil, IndianRupee,
  CheckCircle2, XCircle, Clock, Phone, User, Mail, FileText, ShieldCheck,
  Sparkles, Compass, Mountain, Palmtree, Waves, Tent, Ship, Camera,
  AlertCircle, BadgeCheck, Receipt, Hash, FileCheck, Utensils, Baby,
  Accessibility, ChevronRight, RefreshCw, Search, Contact, Package,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
  DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Constants ─────────────────────────────────────────────────────────────
const DESTINATION_META: Record<string, { icon: any; color: string }> = {
  "Goa": { icon: Palmtree, color: "bg-emerald-100 text-emerald-700" },
  "Kerala": { icon: Ship, color: "bg-teal-100 text-teal-700" },
  "Rajasthan": { icon: Camera, color: "bg-amber-100 text-amber-700" },
  "Himachal": { icon: Mountain, color: "bg-sky-100 text-sky-700" },
  "Kashmir": { icon: Mountain, color: "bg-cyan-100 text-cyan-700" },
  "Andaman": { icon: Waves, color: "bg-blue-100 text-blue-700" },
  "Uttarakhand": { icon: Tent, color: "bg-lime-100 text-lime-700" },
  "Agra": { icon: Camera, color: "bg-rose-100 text-rose-700" },
  "Default": { icon: Compass, color: "bg-gray-100 text-gray-700" },
}

const ITINERARY_STATUS_META: Record<string, { label: string; color: string }> = {
  "active": { label: "Active", color: "bg-green-100 text-green-700" },
  "sold-out": { label: "Sold Out", color: "bg-amber-100 text-amber-700" },
  "expired": { label: "Expired", color: "bg-red-100 text-red-700" },
  "draft": { label: "Draft", color: "bg-gray-100 text-gray-700" },
}

const BOOKING_STATUS_META: Record<string, { label: string; color: string }> = {
  "pending": { label: "Pending", color: "bg-amber-100 text-amber-700" },
  "confirmed": { label: "Confirmed", color: "bg-green-100 text-green-700" },
  "in-progress": { label: "In Progress", color: "bg-blue-100 text-blue-700" },
  "completed": { label: "Completed", color: "bg-emerald-200 text-emerald-800" },
  "cancelled": { label: "Cancelled", color: "bg-red-100 text-red-700" },
}

const BOOKING_PIPELINE = ["pending", "confirmed", "in-progress", "completed"] as const

const PAYMENT_STATUS_META: Record<string, { label: string; color: string }> = {
  "pending": { label: "Pending", color: "bg-red-100 text-red-700" },
  "partial": { label: "Partial", color: "bg-amber-100 text-amber-700" },
  "paid": { label: "Paid", color: "bg-green-100 text-green-700" },
  "refunded": { label: "Refunded", color: "bg-purple-100 text-purple-700" },
}

const DIETARY_OPTIONS = [
  "Vegetarian", "Jain", "Vegan", "Egg", "No Onion/Garlic",
  "No Beef", "No Pork", "No Seafood", "Halal", "Gluten-Free",
  "Lactose-Free", "Nut Allergy",
] as const

const INCLUSIONS_LIST = [
  "Hotels", "Breakfast", "Lunch", "Dinner", "Sightseeing", "Transfers",
  "Flights", "Train", "Cab", "Cruise", "Guide", "Permits",
  "Travel Insurance", "Bonfire", "Welcome Drinks",
] as const

const EXCLUSIONS_LIST = [
  "Airfare", "Train Fare", "Lunch", "Dinner", "Personal Expenses",
  "Activities", "Drinks", "Shopping", "Visa Fees", "Tips", "Laundry",
] as const

const DOCUMENT_TYPES = [
  "Passport", "Visa", "Flight Tickets", "Train Tickets", "Bus Tickets",
  "Hotel Voucher", "Travel Insurance", "ID Proof", "Vaccination Certificate",
  "PAN Card", "Covid Certificate",
] as const

const PACKAGE_DURATIONS = [
  "1N/2D", "2N/3D", "3N/4D", "4N/5D", "5N/6D", "6N/7D", "7N/8D", "8N/9D", "10N/11D", "12N/13D",
] as const

// Safely parse a JSON string field
function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.map(String)
    return []
  } catch {
    return []
  }
}

// Build ISO date string for datetime-local input
function toLocalInput(d?: Date | string | null): string {
  if (!d) return ""
  const date = typeof d === "string" ? new Date(d) : d
  if (isNaN(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// ─── Main Tab Component ─────────────────────────────────────────────────────
export function TravelTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [customers, setCustomers] = useState<any[]>([])
  const [itineraries, setItineraries] = useState<any[]>([])
  const [bookings, setBookings] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  // Filter states
  const [customerSearch, setCustomerSearch] = useState<string>("")
  const [itineraryFilter, setItineraryFilter] = useState<string>("all")
  const [itinerarySearch, setItinerarySearch] = useState<string>("")
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>("all")
  const [bookingSearch, setBookingSearch] = useState<string>("")

  // Edit dialogs
  const [editingCustomer, setEditingCustomer] = useState<any | null>(null)
  const [editingItinerary, setEditingItinerary] = useState<any | null>(null)
  const [editingBooking, setEditingBooking] = useState<any | null>(null)
  const [viewBooking, setViewBooking] = useState<any | null>(null)

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/travel/dashboard").then(setDashboard).catch(() => {})
    api.get<{ customers: any[] }>("/api/v1/travel/customers").then((c) => setCustomers(c.customers || [])).catch(() => {})
    api.get<{ itineraries: any[] }>("/api/v1/travel/itineraries").then((i) => setItineraries(i.itineraries || [])).catch(() => {})
    api.get<{ bookings: any[] }>("/api/v1/travel/bookings").then((b) => setBookings(b.bookings || [])).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  if (loading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading travel dashboard…</div>
  }

  const s = dashboard?.summary || {}

  // Filter customers
  const filteredCustomers = customers.filter((c) => {
    if (customerSearch) {
      const q = customerSearch.toLowerCase()
      const hay = `${c.name} ${c.phone} ${c.email || ""} ${c.passportNumber || ""}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  // Filter itineraries
  const filteredItineraries = itineraries.filter((it) => {
    if (itineraryFilter !== "all" && it.status !== itineraryFilter) return false
    if (itinerarySearch) {
      const q = itinerarySearch.toLowerCase()
      const hay = `${it.title} ${it.destination} ${it.description || ""}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  // Filter bookings
  const filteredBookings = bookings.filter((b) => {
    if (bookingStatusFilter !== "all" && b.status !== bookingStatusFilter) return false
    if (bookingSearch) {
      const q = bookingSearch.toLowerCase()
      const hay = `${b.bookingRef} ${b.customerName} ${b.customerPhone} ${b.customerEmail || ""} ${b.packageName} ${b.destination}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const destinationMeta = (dest: string) =>
    DESTINATION_META[dest] || DESTINATION_META["Default"]

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center gap-3">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
            <Plane className="w-5 h-5" />
          </div>
          <div>
            <div className="font-medium">Travel Agency Operations</div>
            <div className="text-sm text-muted-foreground">
              Manage customers, itinerary packages, and trip bookings with passport tracking, payment status, and document checklists.
              Upload your packages as knowledge documents — the AI chatbot recommends packages like &quot;Goa 3N/4D&quot;, &quot;Kerala backwaters&quot; or &quot;Himachal trekking&quot; to enquiring customers.
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Customers" value={s.totalCustomers || 0} icon={Users} accent />
        <StatCard label="Active Packages" value={s.activeItineraries || 0} icon={Compass} />
        <StatCard label="Upcoming Trips" value={s.upcomingBookings || 0} icon={Calendar} />
        <StatCard label="Total Bookings" value={s.totalBookings || 0} icon={Plane} />
      </div>

      {/* Revenue cards */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand">
              <IndianRupee className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Total Revenue (Active Bookings)</div>
              <div className="text-xl font-bold">₹{(s.totalRevenue || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-green-100 text-green-700">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Collected</div>
              <div className="text-xl font-bold">₹{(s.totalCollected || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</div>
            </div>
          </CardContent>
        </Card>
        <Card className={cn((s.totalPending || 0) > 0 && "border-amber-300")}>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-amber-100 text-amber-700">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Pending Collections</div>
              <div className="text-xl font-bold text-amber-700">₹{(s.totalPending || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Destination breakdown */}
      {dashboard?.bookingsByDestination?.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <div className="text-sm font-medium mb-3 flex items-center gap-2"><MapPin className="w-4 h-4" /> Bookings by Destination</div>
            <div className="flex flex-wrap gap-2">
              {dashboard.bookingsByDestination.map((d: any) => {
                const meta = destinationMeta(d.destination)
                const Icon = meta.icon
                return (
                  <div key={d.destination} className={cn("flex items-center gap-2 px-3 py-1.5 rounded-full text-xs", meta.color)}>
                    <Icon className="w-3.5 h-3.5" />
                    <span className="font-medium">{d.destination}</span>
                    <Badge variant="outline" className="bg-white/60 text-[10px] border-0">{d.count}</Badge>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs defaultValue="bookings">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="bookings"><Plane className="w-4 h-4 mr-2" /> Bookings ({bookings.length})</TabsTrigger>
          <TabsTrigger value="customers"><Users className="w-4 h-4 mr-2" /> Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="itineraries"><Compass className="w-4 h-4 mr-2" /> Itineraries ({itineraries.length})</TabsTrigger>
        </TabsList>

        {/* ─── Bookings tab ─────────────────────────────────────────────────── */}
        <TabsContent value="bookings" className="space-y-4">
          {/* Filter bar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={bookingSearch}
                onChange={(e) => setBookingSearch(e.target.value)}
                placeholder="Search by ref, name, phone, destination…"
                className="pl-8"
              />
            </div>
            <Select value={bookingStatusFilter} onValueChange={setBookingStatusFilter}>
              <SelectTrigger className="w-[160px]"><SelectValue placeholder="All statuses" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {BOOKING_PIPELINE.map((st) => (
                  <SelectItem key={st} value={st}>{BOOKING_STATUS_META[st]?.label || st}</SelectItem>
                ))}
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            <BookingDialog
              customers={customers}
              itineraries={itineraries}
              onSaved={loadAll}
              trigger={<Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> New Booking</Button>}
            />
          </div>

          {filteredBookings.length === 0 ? (
            <EmptyState icon={Plane} title="No bookings yet" desc="Add your first trip booking. Customers from the Customers tab will be available for auto-fill." />
          ) : (
            <div className="space-y-2">
              {filteredBookings.map((b) => {
                const meta = destinationMeta(b.destination)
                const DestIcon = meta.icon
                const statusMeta = BOOKING_STATUS_META[b.status] || { label: b.status, color: "bg-gray-100" }
                const payMeta = PAYMENT_STATUS_META[b.paymentStatus] || { label: b.paymentStatus, color: "bg-gray-100" }
                const balance = (b.totalAmount || 0) - (b.paidAmount || 0)
                return (
                  <Card key={b.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className={cn("flex items-center justify-center w-10 h-10 rounded-full shrink-0", meta.color)}>
                            <DestIcon className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm flex items-center gap-1">
                                <Hash className="w-3 h-3" />{b.bookingRef}
                              </span>
                              <Badge className={cn(statusMeta.color, "text-[10px]")}>{statusMeta.label}</Badge>
                              <Badge className={cn(payMeta.color, "text-[10px]")}>Payment: {payMeta.label}</Badge>
                              {b.customerId && (
                                <Badge variant="outline" className="text-[10px] bg-brand/5 text-brand border-brand/30">
                                  <Sparkles className="w-2.5 h-2.5 mr-0.5" />Linked
                                </Badge>
                              )}
                            </div>
                            <div className="font-medium text-sm mt-1">{b.packageName}</div>
                            <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1 flex-wrap">
                              <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{b.destination}</span>
                              <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{new Date(b.travelDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</span>
                              <span className="flex items-center gap-1"><Users className="w-3 h-3" />{b.numAdults}A {b.numChildren > 0 && `+ ${b.numChildren}C`}</span>
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                              <span className="flex items-center gap-1"><User className="w-3 h-3" />{b.customerName}</span>
                              <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{b.customerPhone}</span>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-sm font-bold">₹{(b.totalAmount || 0).toLocaleString("en-IN")}</div>
                          {balance > 0 && (
                            <div className="text-[11px] text-amber-700">Balance ₹{balance.toLocaleString("en-IN")}</div>
                          )}
                          <div className="flex gap-1 mt-1 justify-end">
                            <Button size="sm" variant="ghost" onClick={() => setViewBooking(b)}><FileText className="w-3.5 h-3.5" /></Button>
                            <Button size="sm" variant="ghost" onClick={() => setEditingBooking(b)}><Pencil className="w-3.5 h-3.5" /></Button>
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Customers tab ────────────────────────────────────────────────── */}
        <TabsContent value="customers" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search by name, phone, passport…"
                className="pl-8"
              />
            </div>
            <CustomerDialog
              onSaved={loadAll}
              trigger={<Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Customer</Button>}
            />
          </div>

          {filteredCustomers.length === 0 ? (
            <EmptyState icon={Users} title="No customers yet" desc="Add your first travel customer. Customers can be linked to multiple bookings." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredCustomers.map((c) => {
                const dietary = parseJsonArray(c.dietaryPrefs)
                const passportExpiringSoon = c.passportExpiry && (() => {
                  const d = new Date(c.passportExpiry)
                  if (isNaN(d.getTime())) return false
                  const days = Math.ceil((d.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
                  return days > 0 && days < 180
                })()
                const passportExpired = c.passportExpiry && (() => {
                  const d = new Date(c.passportExpiry)
                  return !isNaN(d.getTime()) && d.getTime() < Date.now()
                })()
                return (
                  <Card key={c.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <div className="flex items-center justify-center w-9 h-9 rounded-full bg-brand/10 text-brand shrink-0">
                            <User className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-medium text-sm truncate">{c.name}</div>
                            <div className="text-xs text-muted-foreground flex items-center gap-1"><Phone className="w-3 h-3" />{c.phone}</div>
                          </div>
                        </div>
                        <div className="flex gap-1 shrink-0">
                          <Button size="sm" variant="ghost" onClick={() => setEditingCustomer(c)}><Pencil className="w-3.5 h-3.5" /></Button>
                        </div>
                      </div>
                      {c.email && (
                        <div className="text-xs text-muted-foreground flex items-center gap-1 mt-1.5"><Mail className="w-3 h-3" />{c.email}</div>
                      )}
                      {c.passportNumber && (
                        <div className="mt-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge variant="outline" className={cn("text-[10px]", passportExpired ? "text-red-700 border-red-300" : passportExpiringSoon ? "text-amber-700 border-amber-300" : "text-blue-700 border-blue-300")}>
                              <ShieldCheck className="w-2.5 h-2.5 mr-0.5" />{c.passportNumber}
                            </Badge>
                            {c.passportExpiry && (
                              <span className={cn("text-[10px]", passportExpired ? "text-red-700" : passportExpiringSoon ? "text-amber-700" : "text-muted-foreground")}>
                                {new Date(c.passportExpiry).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}
                                {passportExpired ? " (expired)" : passportExpiringSoon ? " (expiring)" : ""}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {dietary.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {dietary.slice(0, 3).map((d) => <Badge key={d} variant="secondary" className="text-[9px]"><Utensils className="w-2.5 h-2.5 mr-0.5" />{d}</Badge>)}
                          {dietary.length > 3 && <Badge variant="outline" className="text-[9px]">+{dietary.length - 3}</Badge>}
                        </div>
                      )}
                      {c.specialNeeds && (
                        <div className="text-[10px] text-muted-foreground mt-1.5 flex items-center gap-1"><Accessibility className="w-3 h-3" />{c.specialNeeds}</div>
                      )}
                      <div className="flex items-center gap-3 mt-3 text-[10px] text-muted-foreground">
                        <span className="flex items-center gap-1"><Plane className="w-3 h-3" />{c.totalBookings || 0} trips</span>
                        <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" />{(c.lifetimeValue || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}</span>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Itineraries tab ─────────────────────────────────────────────── */}
        <TabsContent value="itineraries" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={itinerarySearch}
                onChange={(e) => setItinerarySearch(e.target.value)}
                placeholder="Search by title, destination…"
                className="pl-8"
              />
            </div>
            <Select value={itineraryFilter} onValueChange={setItineraryFilter}>
              <SelectTrigger className="w-[150px]"><SelectValue placeholder="All statuses" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {Object.entries(ITINERARY_STATUS_META).map(([v, m]) => (
                  <SelectItem key={v} value={v}>{m.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ItineraryDialog
              onSaved={loadAll}
              trigger={<Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Package</Button>}
            />
          </div>

          {filteredItineraries.length === 0 ? (
            <EmptyState icon={Compass} title="No itineraries yet" desc="Add packages like Goa 3N/4D, Kerala backwaters, or Himachal trekking — the AI chatbot will recommend them to enquiring customers." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredItineraries.map((it) => {
                const meta = destinationMeta(it.destination)
                const DestIcon = meta.icon
                const inclusions = parseJsonArray(it.inclusions)
                const exclusions = parseJsonArray(it.exclusions)
                const statusMeta = ITINERARY_STATUS_META[it.status] || { label: it.status, color: "bg-gray-100" }
                return (
                  <Card key={it.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <div className={cn("flex items-center justify-center w-9 h-9 rounded-lg", meta.color)}>
                            <DestIcon className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="text-xs font-medium leading-tight">{it.destination}</div>
                            <div className="text-[10px] text-muted-foreground">{it.duration}</div>
                          </div>
                        </div>
                        <Badge className={cn(statusMeta.color, "text-[10px]")}>{statusMeta.label}</Badge>
                      </div>
                      <div className="font-medium text-sm mb-2 line-clamp-2">{it.title}</div>
                      {it.description && (
                        <div className="text-xs text-muted-foreground line-clamp-2 mb-2">{it.description}</div>
                      )}
                      <div className="flex items-end justify-between mb-2">
                        <div>
                          <div className="text-lg font-bold">₹{(it.pricePerPerson || 0).toLocaleString("en-IN")}</div>
                          <div className="text-[10px] text-muted-foreground">per adult</div>
                        </div>
                        {it.priceChild != null && (
                          <div className="text-right">
                            <div className="text-sm font-semibold">₹{(it.priceChild || 0).toLocaleString("en-IN")}</div>
                            <div className="text-[10px] text-muted-foreground">per child</div>
                          </div>
                        )}
                      </div>
                      {inclusions.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-1.5">
                          {inclusions.slice(0, 4).map((i) => <Badge key={i} variant="outline" className="text-[9px] bg-green-50 text-green-700 border-green-200"><CheckCircle2 className="w-2.5 h-2.5 mr-0.5" />{i}</Badge>)}
                          {inclusions.length > 4 && <Badge variant="outline" className="text-[9px]">+{inclusions.length - 4}</Badge>}
                        </div>
                      )}
                      {exclusions.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {exclusions.slice(0, 3).map((i) => <Badge key={i} variant="outline" className="text-[9px] bg-red-50 text-red-700 border-red-200"><XCircle className="w-2.5 h-2.5 mr-0.5" />{i}</Badge>)}
                          {exclusions.length > 3 && <Badge variant="outline" className="text-[9px]">+{exclusions.length - 3}</Badge>}
                        </div>
                      )}
                      {it.maxGroupSize && (
                        <div className="text-[10px] text-muted-foreground mt-2 flex items-center gap-1"><Users className="w-3 h-3" />Max group: {it.maxGroupSize}</div>
                      )}
                      <div className="flex justify-end mt-2">
                        <Button size="sm" variant="ghost" onClick={() => setEditingItinerary(it)}><Pencil className="w-3.5 h-3.5" /></Button>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ─── Dialogs ────────────────────────────────────────────────────────── */}
      {editingCustomer && (
        <CustomerDialog
          open
          onOpenChange={(o) => !o && setEditingCustomer(null)}
          customer={editingCustomer}
          onSaved={() => { loadAll(); setEditingCustomer(null) }}
        />
      )}
      {editingItinerary && (
        <ItineraryDialog
          open
          onOpenChange={(o) => !o && setEditingItinerary(null)}
          itinerary={editingItinerary}
          onSaved={() => { loadAll(); setEditingItinerary(null) }}
        />
      )}
      {editingBooking && (
        <BookingDialog
          open
          onOpenChange={(o) => !o && setEditingBooking(null)}
          booking={editingBooking}
          customers={customers}
          itineraries={itineraries}
          onSaved={() => { loadAll(); setEditingBooking(null) }}
        />
      )}
      {viewBooking && (
        <BookingDetailDialog
          booking={viewBooking}
          onClose={() => setViewBooking(null)}
          onSaved={loadAll}
        />
      )}
    </div>
  )
}

// ─── Customer Create/Edit Dialog ────────────────────────────────────────────
function CustomerDialog({
  open, onOpenChange, customer, onSaved, trigger,
}: {
  open?: boolean
  onOpenChange?: (o: boolean) => void
  customer?: any
  onSaved: () => void
  trigger?: React.ReactNode
}) {
  const initial = customer || {
    name: "", phone: "", email: "", address: "", passportNumber: "", passportExpiry: "",
    dietaryPrefs: [] as string[], specialNeeds: "", notes: "",
  }
  const [form, setForm] = useState<any>({
    ...initial,
    dietaryPrefs: Array.isArray(initial.dietaryPrefs)
      ? initial.dietaryPrefs
      : parseJsonArray(initial.dietaryPrefs),
  })
  const [passportExpiry, setPassportExpiry] = useState<string>(
    initial.passportExpiry ? toLocalInput(initial.passportExpiry) : ""
  )
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.name || !form.phone) {
      toast.error("Name and phone are required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        name: form.name,
        phone: form.phone,
        email: form.email || undefined,
        address: form.address || undefined,
        passportNumber: form.passportNumber || undefined,
        passportExpiry: passportExpiry || undefined,
        dietaryPrefs: JSON.stringify(form.dietaryPrefs || []),
        specialNeeds: form.specialNeeds || undefined,
        notes: form.notes || undefined,
      }
      if (customer) {
        await api.patch(`/api/v1/travel/customers/${customer.id}`, payload)
        toast.success("Customer updated!")
      } else {
        await api.post("/api/v1/travel/customers", payload)
        toast.success("Customer added!")
      }
      onOpenChange?.(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!customer) return
    setSaving(true)
    try {
      await api.delete(`/api/v1/travel/customers/${customer.id}`)
      toast.success("Customer deleted")
      onOpenChange?.(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <User className="w-5 h-5" /> {customer ? "Edit Customer" : "Add Travel Customer"}
          </DialogTitle>
          <DialogDescription>Customer profile with passport & dietary preferences — used to autofill future bookings.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Name *</Label>
            <Input value={form.name || ""} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Rohit Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Phone *</Label>
            <Input value={form.phone || ""} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Email</Label>
            <Input type="email" value={form.email || ""} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="rohit@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Address</Label>
            <Input value={form.address || ""} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Andheri West, Mumbai" />
          </div>
          <div className="space-y-1.5">
            <Label>Passport Number</Label>
            <Input value={form.passportNumber || ""} onChange={(e) => setForm({ ...form, passportNumber: e.target.value })} placeholder="A1234567" />
          </div>
          <div className="space-y-1.5">
            <Label>Passport Expiry</Label>
            <Input type="date" value={passportExpiry ? passportExpiry.split("T")[0] : ""} onChange={(e) => setPassportExpiry(e.target.value ? new Date(e.target.value).toISOString() : "")} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Dietary Preferences</Label>
            <div className="flex flex-wrap gap-2">
              {DIETARY_OPTIONS.map((d) => {
                const selected = (form.dietaryPrefs || []).includes(d)
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setForm({
                      ...form,
                      dietaryPrefs: selected
                        ? (form.dietaryPrefs || []).filter((x: string) => x !== d)
                        : [...(form.dietaryPrefs || []), d],
                    })}
                    className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-brand text-brand-foreground border-brand" : "bg-background border-border")}
                  >
                    {d}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Special Needs</Label>
            <Input value={form.specialNeeds || ""} onChange={(e) => setForm({ ...form, specialNeeds: e.target.value })} placeholder="Wheelchair access, infant, etc." />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Prefers window seat, honeymoon trip, anniversary cake…" />
          </div>
        </div>
        <DialogFooter className="gap-2">
          {customer && (
            <Button variant="destructive" onClick={handleDelete} disabled={saving} className="mr-auto">
              <Trash2 className="w-4 h-4 mr-1" /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange?.(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : customer ? "Update Customer" : "Save Customer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Itinerary Create/Edit Dialog ────────────────────────────────────────────
function ItineraryDialog({
  open, onOpenChange, itinerary, onSaved, trigger,
}: {
  open?: boolean
  onOpenChange?: (o: boolean) => void
  itinerary?: any
  onSaved: () => void
  trigger?: React.ReactNode
}) {
  const initial = itinerary || {
    title: "", destination: "Goa", duration: "3N/4D", description: "",
    inclusions: [] as string[], exclusions: [] as string[],
    pricePerPerson: 0, priceChild: undefined as number | undefined,
    startDate: "", endDate: "", status: "active", maxGroupSize: undefined as number | undefined,
    imageUrl: "",
  }
  const [form, setForm] = useState<any>({
    ...initial,
    inclusions: Array.isArray(initial.inclusions) ? initial.inclusions : parseJsonArray(initial.inclusions),
    exclusions: Array.isArray(initial.exclusions) ? initial.exclusions : parseJsonArray(initial.exclusions),
  })
  const [startDate, setStartDate] = useState<string>(initial.startDate ? toLocalInput(initial.startDate).split("T")[0] : "")
  const [endDate, setEndDate] = useState<string>(initial.endDate ? toLocalInput(initial.endDate).split("T")[0] : "")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.title || !form.destination || !form.duration || form.pricePerPerson === undefined) {
      toast.error("Title, destination, duration and price are required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        title: form.title,
        destination: form.destination,
        duration: form.duration,
        description: form.description || undefined,
        inclusions: JSON.stringify(form.inclusions || []),
        exclusions: JSON.stringify(form.exclusions || []),
        pricePerPerson: Number(form.pricePerPerson) || 0,
        priceChild: form.priceChild !== undefined && form.priceChild !== "" ? Number(form.priceChild) : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        status: form.status || "active",
        maxGroupSize: form.maxGroupSize !== undefined && form.maxGroupSize !== "" ? Number(form.maxGroupSize) : undefined,
        imageUrl: form.imageUrl || undefined,
      }
      if (itinerary) {
        await api.patch(`/api/v1/travel/itineraries/${itinerary.id}`, payload)
        toast.success("Package updated!")
      } else {
        await api.post("/api/v1/travel/itineraries", payload)
        toast.success("Package added!")
      }
      onOpenChange?.(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!itinerary) return
    setSaving(true)
    try {
      await api.delete(`/api/v1/travel/itineraries/${itinerary.id}`)
      toast.success("Package deleted")
      onOpenChange?.(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Compass className="w-5 h-5" /> {itinerary ? "Edit Package" : "Add Travel Package"}
          </DialogTitle>
          <DialogDescription>Create a travel itinerary with inclusions, exclusions, and per-person pricing.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Title *</Label>
            <Input value={form.title || ""} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Goa Beach Holiday 3N/4D" />
          </div>
          <div className="space-y-1.5">
            <Label>Destination *</Label>
            <Select value={form.destination} onValueChange={(v) => setForm({ ...form, destination: v })}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {Object.keys(DESTINATION_META).filter(k => k !== "Default").map((d) => (
                  <SelectItem key={d} value={d}>{d}</SelectItem>
                ))}
                <SelectItem value="Custom">Other (enter in title)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Duration *</Label>
            <Select value={form.duration} onValueChange={(v) => setForm({ ...form, duration: v })}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {PACKAGE_DURATIONS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Price per Adult (₹) *</Label>
            <Input type="number" value={form.pricePerPerson || ""} onChange={(e) => setForm({ ...form, pricePerPerson: e.target.value })} placeholder="12999" />
          </div>
          <div className="space-y-1.5">
            <Label>Price per Child (₹)</Label>
            <Input type="number" value={form.priceChild ?? ""} onChange={(e) => setForm({ ...form, priceChild: e.target.value })} placeholder="8999" />
          </div>
          <div className="space-y-1.5">
            <Label>Start Date</Label>
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>End Date</Label>
            <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status || "active"} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(ITINERARY_STATUS_META).map(([v, m]) => <SelectItem key={v} value={v}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Max Group Size</Label>
            <Input type="number" value={form.maxGroupSize ?? ""} onChange={(e) => setForm({ ...form, maxGroupSize: e.target.value })} placeholder="20" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Image URL</Label>
            <Input value={form.imageUrl || ""} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} placeholder="https://example.com/goa-beach.jpg" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description || ""} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="3 nights in North Goa, Baga beach shacks, Mandovi river cruise, Dudhsagar waterfall visit…" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Inclusions</Label>
            <div className="flex flex-wrap gap-2">
              {INCLUSIONS_LIST.map((i) => {
                const selected = (form.inclusions || []).includes(i)
                return (
                  <button key={i} type="button" onClick={() => setForm({
                    ...form,
                    inclusions: selected ? (form.inclusions || []).filter((x: string) => x !== i) : [...(form.inclusions || []), i],
                  })} className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-green-100 text-green-800 border-green-400" : "bg-background border-border")}>
                    <CheckCircle2 className="w-3 h-3 inline mr-1" />{i}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Exclusions</Label>
            <div className="flex flex-wrap gap-2">
              {EXCLUSIONS_LIST.map((i) => {
                const selected = (form.exclusions || []).includes(i)
                return (
                  <button key={i} type="button" onClick={() => setForm({
                    ...form,
                    exclusions: selected ? (form.exclusions || []).filter((x: string) => x !== i) : [...(form.exclusions || []), i],
                  })} className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-red-100 text-red-800 border-red-400" : "bg-background border-border")}>
                    <XCircle className="w-3 h-3 inline mr-1" />{i}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        <DialogFooter className="gap-2">
          {itinerary && (
            <Button variant="destructive" onClick={handleDelete} disabled={saving} className="mr-auto">
              <Trash2 className="w-4 h-4 mr-1" /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange?.(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : itinerary ? "Update Package" : "Save Package"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Booking Create/Edit Dialog ─────────────────────────────────────────────
function BookingDialog({
  open, onOpenChange, booking, customers, itineraries, onSaved, trigger,
}: {
  open?: boolean
  onOpenChange?: (o: boolean) => void
  booking?: any
  customers: any[]
  itineraries: any[]
  onSaved: () => void
  trigger?: React.ReactNode
}) {
  const initial = booking || {
    customerId: "", itineraryId: "",
    customerName: "", customerPhone: "", customerEmail: "",
    packageName: "", destination: "Goa",
    travelDate: "", returnDate: "",
    numAdults: 2, numChildren: 0,
    totalAmount: 0, paidAmount: 0,
    status: "pending", paymentStatus: "pending",
    notes: "", documents: [] as string[],
  }
  const [form, setForm] = useState<any>({
    ...initial,
    documents: Array.isArray(initial.documents) ? initial.documents : parseJsonArray(initial.documents),
  })
  const [travelDate, setTravelDate] = useState<string>(initial.travelDate ? toLocalInput(initial.travelDate) : "")
  const [returnDate, setReturnDate] = useState<string>(initial.returnDate ? toLocalInput(initial.returnDate) : "")
  const [saving, setSaving] = useState(false)

  const handleCustomerSelect = (id: string) => {
    setForm({ ...form, customerId: id })
    if (id) {
      const c = customers.find((x) => x.id === id)
      if (c) {
        setForm((f: any) => ({
          ...f,
          customerId: id,
          customerName: c.name,
          customerPhone: c.phone,
          customerEmail: c.email || f.customerEmail,
        }))
      }
    }
  }

  const handleItinerarySelect = (id: string) => {
    setForm({ ...form, itineraryId: id })
    if (id) {
      const it = itineraries.find((x) => x.id === id)
      if (it) {
        const adults = Number(form.numAdults) || 1
        const children = Number(form.numChildren) || 0
        const total = (it.pricePerPerson || 0) * adults + (it.priceChild || 0) * children
        setForm((f: any) => ({
          ...f,
          itineraryId: id,
          packageName: it.title,
          destination: it.destination,
          totalAmount: total,
        }))
      }
    }
  }

  const recalcTotal = () => {
    if (!form.itineraryId) return
    const it = itineraries.find((x) => x.id === form.itineraryId)
    if (!it) return
    const adults = Number(form.numAdults) || 0
    const children = Number(form.numChildren) || 0
    const total = (it.pricePerPerson || 0) * adults + (it.priceChild || 0) * children
    setForm((f: any) => ({ ...f, totalAmount: total }))
  }

  const handleSave = async () => {
    if (!form.customerName || !form.customerPhone || !form.packageName || !form.destination) {
      toast.error("Customer name, phone, package name and destination are required")
      return
    }
    if (!travelDate) {
      toast.error("Travel date is required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        customerId: form.customerId || undefined,
        itineraryId: form.itineraryId || undefined,
        customerName: form.customerName,
        customerPhone: form.customerPhone,
        customerEmail: form.customerEmail || undefined,
        packageName: form.packageName,
        destination: form.destination,
        travelDate,
        returnDate: returnDate || undefined,
        numAdults: Number(form.numAdults) || 1,
        numChildren: Number(form.numChildren) || 0,
        totalAmount: Number(form.totalAmount) || 0,
        paidAmount: Number(form.paidAmount) || 0,
        status: form.status || "pending",
        paymentStatus: form.paymentStatus || "pending",
        notes: form.notes || undefined,
        documents: JSON.stringify(form.documents || []),
      }
      if (booking) {
        await api.patch(`/api/v1/travel/bookings/${booking.id}`, payload)
        toast.success("Booking updated!")
      } else {
        await api.post("/api/v1/travel/bookings", payload)
        toast.success("Booking created!")
      }
      onOpenChange?.(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!booking) return
    setSaving(true)
    try {
      await api.delete(`/api/v1/travel/bookings/${booking.id}`)
      toast.success("Booking deleted")
      onOpenChange?.(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plane className="w-5 h-5" /> {booking ? `Edit Booking ${booking.bookingRef || ""}` : "New Booking"}
          </DialogTitle>
          <DialogDescription>
            Link a customer + itinerary package. Auto-calculates total amount from package pricing.
          </DialogDescription>
        </DialogHeader>

        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Link Customer (optional — autofills details)</Label>
            <Select value={form.customerId || "_none"} onValueChange={(v) => handleCustomerSelect(v === "_none" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Walk-in / ad-hoc (no link)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">Walk-in / ad-hoc</SelectItem>
                {customers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name} · {c.phone}{c.totalBookings > 0 ? ` (${c.totalBookings} trips)` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Customer Name *</Label>
            <Input value={form.customerName || ""} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Rohit Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Customer Phone *</Label>
            <Input value={form.customerPhone || ""} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Customer Email</Label>
            <Input type="email" value={form.customerEmail || ""} onChange={(e) => setForm({ ...form, customerEmail: e.target.value })} placeholder="rohit@example.com" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Link Itinerary Package (optional — autofills package & price)</Label>
            <Select value={form.itineraryId || "_none"} onValueChange={(v) => handleItinerarySelect(v === "_none" ? "" : v)}>
              <SelectTrigger><SelectValue placeholder="Custom package (no link)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">Custom package</SelectItem>
                {itineraries.map((it) => (
                  <SelectItem key={it.id} value={it.id}>{it.title} · {it.destination} · ₹{it.pricePerPerson?.toLocaleString("en-IN")}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Package Name *</Label>
            <Input value={form.packageName || ""} onChange={(e) => setForm({ ...form, packageName: e.target.value })} placeholder="Goa Beach Holiday 3N/4D" />
          </div>
          <div className="space-y-1.5">
            <Label>Destination *</Label>
            <Select value={form.destination} onValueChange={(v) => setForm({ ...form, destination: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.keys(DESTINATION_META).filter(k => k !== "Default").map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                <SelectItem value="Custom">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Travel Date *</Label>
            <Input type="datetime-local" value={travelDate} onChange={(e) => setTravelDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Return Date</Label>
            <Input type="datetime-local" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Adults</Label>
            <Input type="number" min={1} value={form.numAdults ?? 2} onChange={(e) => { setForm({ ...form, numAdults: e.target.value }); setTimeout(recalcTotal, 0) }} />
          </div>
          <div className="space-y-1.5">
            <Label>Children</Label>
            <Input type="number" min={0} value={form.numChildren ?? 0} onChange={(e) => { setForm({ ...form, numChildren: e.target.value }); setTimeout(recalcTotal, 0) }} />
          </div>
          <div className="space-y-1.5">
            <Label>Total Amount (₹)</Label>
            <Input type="number" value={form.totalAmount ?? 0} onChange={(e) => setForm({ ...form, totalAmount: e.target.value })} placeholder="25998" />
          </div>
          <div className="space-y-1.5">
            <Label>Paid Amount (₹)</Label>
            <Input type="number" value={form.paidAmount ?? 0} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} placeholder="10000" />
          </div>
          <div className="space-y-1.5">
            <Label>Booking Status</Label>
            <Select value={form.status || "pending"} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(BOOKING_STATUS_META).map(([v, m]) => <SelectItem key={v} value={v}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Payment Status</Label>
            <Select value={form.paymentStatus || "pending"} onValueChange={(v) => setForm({ ...form, paymentStatus: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(PAYMENT_STATUS_META).map(([v, m]) => <SelectItem key={v} value={v}>{m.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Documents Checklist</Label>
            <div className="flex flex-wrap gap-2">
              {DOCUMENT_TYPES.map((d) => {
                const selected = (form.documents || []).includes(d)
                return (
                  <button key={d} type="button" onClick={() => setForm({
                    ...form,
                    documents: selected ? (form.documents || []).filter((x: string) => x !== d) : [...(form.documents || []), d],
                  })} className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-brand text-brand-foreground border-brand" : "bg-background border-border")}>
                    <FileCheck className="w-3 h-3 inline mr-1" />{d}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Honeymoon package — request candle-lit dinner. Wheelchair access at airport." />
          </div>
        </div>

        <DialogFooter className="gap-2">
          {booking && (
            <Button variant="destructive" onClick={handleDelete} disabled={saving} className="mr-auto">
              <Trash2 className="w-4 h-4 mr-1" /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange?.(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : booking ? "Update Booking" : "Create Booking"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Booking Detail Dialog (read + status update) ────────────────────────────
function BookingDetailDialog({ booking, onClose, onSaved }: { booking: any; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<string>(booking?.status || "pending")
  const [paymentStatus, setPaymentStatus] = useState<string>(booking?.paymentStatus || "pending")
  const [paidAmount, setPaidAmount] = useState<string>(String(booking?.paidAmount || 0))
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (booking) {
      setStatus(booking.status)
      setPaymentStatus(booking.paymentStatus)
      setPaidAmount(String(booking.paidAmount || 0))
    }
  }, [booking])

  if (!booking) return null

  const handleUpdate = async () => {
    setSaving(true)
    try {
      await api.patch(`/api/v1/travel/bookings/${booking.id}`, {
        status,
        paymentStatus,
        paidAmount: Number(paidAmount) || 0,
      })
      toast.success("Booking updated")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const documents = parseJsonArray(booking.documents)
  const balance = (booking.totalAmount || 0) - (Number(paidAmount) || 0)

  return (
    <Dialog open={!!booking} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plane className="w-5 h-5" /> Booking {booking.bookingRef}
          </DialogTitle>
          <DialogDescription>
            {booking.packageName} · {booking.destination}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {/* Status & payment */}
          <div className="grid sm:grid-cols-2 gap-3">
            <InfoCard label="Travel Date" value={new Date(booking.travelDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} icon={Calendar} />
            {booking.returnDate && <InfoCard label="Return Date" value={new Date(booking.returnDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} icon={Calendar} />}
            <InfoCard label="Adults" value={String(booking.numAdults)} icon={Users} />
            <InfoCard label="Children" value={String(booking.numChildren)} icon={Users} />
            <InfoCard label="Total Amount" value={`₹${(booking.totalAmount || 0).toLocaleString("en-IN")}`} icon={IndianRupee} />
            <InfoCard label="Balance" value={`₹${balance.toLocaleString("en-IN")}`} icon={Receipt} />
          </div>

          {/* Customer */}
          <div className="grid sm:grid-cols-2 gap-3">
            <InfoCard label="Customer Name" value={booking.customerName} icon={User} />
            <InfoCard label="Customer Phone" value={booking.customerPhone} icon={Phone} />
            {booking.customerEmail && <InfoCard label="Email" value={booking.customerEmail} icon={Mail} />}
          </div>

          {/* Documents */}
          {documents.length > 0 && (
            <div className="p-3 rounded-lg bg-brand/5 border border-brand/20">
              <div className="text-xs font-medium text-brand mb-2 flex items-center gap-1"><FileCheck className="w-3.5 h-3.5" /> Documents Checklist</div>
              <div className="flex flex-wrap gap-1.5">
                {documents.map((d) => (
                  <Badge key={d} variant="outline" className="bg-white text-[10px]"><CheckCircle2 className="w-2.5 h-2.5 mr-0.5" />{d}</Badge>
                ))}
              </div>
            </div>
          )}

          {booking.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{booking.notes}</div>
            </div>
          )}

          {/* Status update */}
          <div className="space-y-3 border-t pt-3">
            <div className="grid sm:grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label>Booking Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(BOOKING_STATUS_META).map(([v, m]) => <SelectItem key={v} value={v}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Payment Status</Label>
                <Select value={paymentStatus} onValueChange={setPaymentStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(PAYMENT_STATUS_META).map(([v, m]) => <SelectItem key={v} value={v}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Paid Amount (₹)</Label>
                <Input type="number" value={paidAmount} onChange={(e) => setPaidAmount(e.target.value)} />
              </div>
            </div>
            <Button onClick={handleUpdate} disabled={saving} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
              {saving ? "Updating…" : "Update Booking"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Small helpers ──────────────────────────────────────────────────────────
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
