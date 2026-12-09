"use client"

import { useEffect, useState, useCallback } from "react"
import {
  Scissors, Calendar, Star, User, Plus, Trash2, Pencil, IndianRupee,
  CheckCircle2, Clock, XCircle, AlertCircle, Phone, Sparkles, Search,
  Hand, Smile, Palette, Heart, ChevronRight, MessageSquare,
  BarChart3, Package, Bell, ChevronLeft, TrendingUp, TrendingDown, Gift, Cake,
  ShoppingBag, AlertTriangle, History as HistoryIcon, Ban, RefreshCw, Loader2, Eye, Users,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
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
import { SalonDayCalendar, type DayAppointmentView, type DayBlockedSlotView, type DayStylist } from "@/components/salon/salon-day-calendar"
import { SalonRevenueDashboard } from "@/components/salon/salon-revenue-dashboard"
import { SalonCancellationModal } from "@/components/salon/salon-cancellation-modal"

// ─── Domain constants ──────────────────────────────────────────────────────
const CATEGORIES = ["Hair", "Skin", "Nails", "Spa", "Bridal", "Makeup"] as const
type Category = (typeof CATEGORIES)[number]

const CATEGORY_LABELS: Record<string, string> = {
  Hair: "Hair",
  Skin: "Skin",
  Nails: "Nails",
  Spa: "Spa",
  Bridal: "Bridal",
  Makeup: "Makeup",
}

const CATEGORY_COLORS: Record<string, string> = {
  Hair: "bg-amber-100 text-amber-700",
  Skin: "bg-pink-100 text-pink-700",
  Nails: "bg-purple-100 text-purple-700",
  Spa: "bg-emerald-100 text-emerald-700",
  Bridal: "bg-rose-100 text-rose-700",
  Makeup: "bg-fuchsia-100 text-fuchsia-700",
}

const CATEGORY_ICONS: Record<string, any> = {
  Hair: Scissors,
  Skin: Smile,
  Nails: Hand,
  Spa: Heart,
  Bridal: Sparkles,
  Makeup: Palette,
}

const APPOINTMENT_STATUSES = ["booked", "completed", "cancelled", "no-show"] as const
type ApptStatus = (typeof APPOINTMENT_STATUSES)[number]

const APPT_STATUS_LABELS: Record<string, string> = {
  booked: "Booked",
  completed: "Completed",
  cancelled: "Cancelled",
  "no-show": "No-show",
}

const APPT_STATUS_COLORS: Record<string, string> = {
  booked: "bg-blue-100 text-blue-700",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-700",
  "no-show": "bg-amber-100 text-amber-700",
}

const APPT_STATUS_ICONS: Record<string, any> = {
  booked: Clock,
  completed: CheckCircle2,
  cancelled: XCircle,
  "no-show": AlertCircle,
}

const SOURCE_LABELS: Record<string, string> = {
  ai: "AI Chatbot",
  phone: "Phone",
  "walk-in": "Walk-in",
  website: "Website",
}

const SOURCE_COLORS: Record<string, string> = {
  ai: "bg-brand/10 text-brand",
  phone: "bg-blue-100 text-blue-700",
  "walk-in": "bg-gray-100 text-gray-700",
  website: "bg-purple-100 text-purple-700",
}

const GENDER_LABELS: Record<string, string> = {
  male: "Male",
  female: "Female",
  all: "All",
}

const ALL_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const COMMON_SPECIALTIES = ["Haircut", "Coloring", "Facial", "Cleanup", "Makeup", "Bridal", "Manicure", "Pedicure", "Nail Art", "Beard", "Spa", "Styling"]

// ─── Demo seed data ────────────────────────────────────────────────────────
const DEMO_SERVICES = [
  { name: "Haircut & Style", category: "Hair", description: "Wash, cut, and blow-dry style by senior stylist.", duration: 45, price: 350, forGender: "all", isAvailable: true },
  { name: "Hair Coloring", category: "Hair", description: "Global color with ammonia-free premium brand.", duration: 90, price: 1800, forGender: "female", isAvailable: true },
  { name: "Facial Gold", category: "Skin", description: "24K gold facial for radiant glow & deep cleanse.", duration: 60, price: 1200, forGender: "all", isAvailable: true },
  { name: "Manicure", category: "Nails", description: "Shape, cuticle care, massage & polish.", duration: 30, price: 450, forGender: "female", isAvailable: true },
  { name: "Pedicure", category: "Nails", description: "Foot soak, scrub, exfoliation & polish.", duration: 45, price: 550, forGender: "all", isAvailable: true },
  { name: "Bridal Makeup", category: "Bridal", description: "Complete bridal look with HD makeup, draping & trial.", duration: 180, price: 15000, forGender: "female", isAvailable: true },
  { name: "Spa Massage", category: "Spa", description: "Full body aroma therapy oil massage.", duration: 60, price: 1500, forGender: "all", isAvailable: true },
]

const DEMO_STYLISTS = [
  { name: "Priya Sharma", phone: "+91 98200 11223", specialties: ["Haircut", "Coloring", "Bridal"], rating: 4.9, isActive: true, workingDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], workingHours: "09:00-19:00" },
  { name: "Rekha Menon", phone: "+91 98201 33445", specialties: ["Facial", "Cleanup", "Makeup"], rating: 4.7, isActive: true, workingDays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], workingHours: "10:00-20:00" },
  { name: "Anjali Nair", phone: "+91 90040 67890", specialties: ["Manicure", "Pedicure", "Nail Art"], rating: 4.8, isActive: true, workingDays: ["Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], workingHours: "11:00-21:00" },
  { name: "Vikram Rao", phone: "+91 99300 55667", specialties: ["Haircut", "Beard", "Styling"], rating: 4.6, isActive: true, workingDays: ["Mon", "Tue", "Wed", "Thu", "Fri"], workingHours: "09:00-18:00" },
]

// Demo appointments — built dynamically after services & stylists exist
function buildDemoAppointments(services: any[], stylists: any[]) {
  const findSvc = (n: string) => services.find(s => s.name === n)
  const findSty = (n: string) => stylists.find(s => s.name === n)
  const now = Date.now()
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString()

  return [
    { customerName: "Sneha Patel", customerPhone: "+91 98765 43210", service: findSvc("Haircut & Style"), stylist: findSty("Priya Sharma"), scheduledAt: iso(3 * 3600 * 1000), source: "ai", status: "booked", notes: "Wants shoulder-length cut with layers." },
    { customerName: "Aishwarya Iyer", customerPhone: "+91 98200 77889", service: findSvc("Bridal Makeup"), stylist: findSty("Priya Sharma"), scheduledAt: iso(2 * 86400 * 1000), source: "phone", status: "booked", notes: "Trial on 14th. Wedding on 21st. HD makeup, red & gold theme." },
    { customerName: "Kavya Reddy", customerPhone: "+91 90876 54321", service: findSvc("Facial Gold"), stylist: findSty("Rekha Menon"), scheduledAt: iso(-3600 * 1000), source: "walk-in", status: "completed", notes: "Pre-wedding glow treatment." },
    { customerName: "Meera Joshi", customerPhone: "+91 91234 56780", service: findSvc("Manicure"), stylist: findSty("Anjali Nair"), scheduledAt: iso(-2 * 3600 * 1000), source: "ai", status: "completed", notes: "Gel polish, French tips." },
    { customerName: "Rohan Gupta", customerPhone: "+91 98112 33456", service: findSvc("Haircut & Style"), stylist: findSty("Vikram Rao"), scheduledAt: iso(-4 * 3600 * 1000), source: "walk-in", status: "no-show", notes: "Crew cut fade. Did not arrive." },
    { customerName: "Divya Krishnan", customerPhone: "+91 90090 11122", service: findSvc("Hair Coloring"), stylist: findSty("Priya Sharma"), scheduledAt: iso(5 * 3600 * 1000), source: "website", status: "booked", notes: "Chestnut brown global. Ammonia-free." },
    { customerName: "Pooja Bhat", customerPhone: "+91 99001 22334", service: findSvc("Spa Massage"), stylist: null, scheduledAt: iso(86400 * 1000), source: "ai", status: "booked", notes: "Aroma therapy. Sensitive skin — avoid menthol." },
    { customerName: "Anita Desai", customerPhone: "+91 98180 55667", service: findSvc("Pedicure"), stylist: findSty("Anjali Nair"), scheduledAt: iso(-86400 * 1000), source: "phone", status: "cancelled", notes: "Customer rescheduled to next week." },
  ].filter(a => a.service)
}

// ─── Main SalonTab component ───────────────────────────────────────────────
export function SalonTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [services, setServices] = useState<any[]>([])
  const [stylists, setStylists] = useState<any[]>([])
  const [appointments, setAppointments] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [seedLoading, setSeedLoading] = useState(false)

  // Dialog state
  const [serviceDialogOpen, setServiceDialogOpen] = useState(false)
  const [editingService, setEditingService] = useState<any | null>(null)
  const [stylistDialogOpen, setStylistDialogOpen] = useState(false)
  const [editingStylist, setEditingStylist] = useState<any | null>(null)
  const [apptDialogOpen, setApptDialogOpen] = useState(false)
  const [selectedAppt, setSelectedAppt] = useState<any | null>(null)

  // Filter state
  const [searchSvc, setSearchSvc] = useState("")
  const [searchSty, setSearchSty] = useState("")
  const [searchAppt, setSearchAppt] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/salon/dashboard").then(setDashboard).catch(() => {})
    api.get<{ services: any[] }>("/api/v1/salon/services").then((s) => setServices(s.services)).catch(() => {})
    api.get<{ stylists: any[] }>("/api/v1/salon/stylists").then((st) => setStylists(st.stylists)).catch(() => {})
    api.get<{ appointments: any[] }>("/api/v1/salon/appointments").then((a) => setAppointments(a.appointments)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  const handleLoadDemo = async () => {
    setSeedLoading(true)
    let svcAdded = 0
    let styAdded = 0
    try {
      // 1. Seed services
      for (const s of DEMO_SERVICES) {
        try {
          await api.post("/api/v1/salon/services", s)
          svcAdded++
        } catch (err: any) {
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
            return
          }
        }
      }
      // 2. Seed stylists
      for (const s of DEMO_STYLISTS) {
        try {
          await api.post("/api/v1/salon/stylists", s)
          styAdded++
        } catch (err: any) {
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
            return
          }
        }
      }
      // 3. Re-fetch services & stylists so we can resolve IDs for appointments
      const [svcRes, styRes] = await Promise.all([
        api.get<{ services: any[] }>("/api/v1/salon/services"),
        api.get<{ stylists: any[] }>("/api/v1/salon/stylists"),
      ])
      const demoAppts = buildDemoAppointments(svcRes.services, styRes.stylists)
      let apptAdded = 0
      for (const a of demoAppts) {
        try {
          await api.post("/api/v1/salon/appointments", {
            customerName: a.customerName,
            customerPhone: a.customerPhone,
            serviceId: a.service.id,
            stylistId: a.stylist?.id || null,
            scheduledAt: a.scheduledAt,
            status: a.status,
            source: a.source,
            notes: a.notes,
          })
          apptAdded++
        } catch (err: any) {
          toast.error(err.message)
        }
      }
      toast.success(`Loaded ${svcAdded} services, ${styAdded} stylists, ${apptAdded} appointments.`)
      loadAll()
      onRefresh()
    } finally {
      setSeedLoading(false)
    }
  }

  const filteredServices = services.filter(s => {
    if (categoryFilter !== "all" && s.category !== categoryFilter) return false
    if (!searchSvc) return true
    const q = searchSvc.toLowerCase()
    return s.name?.toLowerCase().includes(q) || s.description?.toLowerCase().includes(q)
  })

  const filteredStylists = stylists.filter(s => {
    if (!searchSty) return true
    const q = searchSty.toLowerCase()
    return s.name?.toLowerCase().includes(q) || s.phone?.toLowerCase().includes(q) || s.specialties?.toLowerCase().includes(q)
  })

  const filteredAppts = appointments.filter(a => {
    if (statusFilter !== "all" && a.status !== statusFilter) return false
    if (!searchAppt) return true
    const q = searchAppt.toLowerCase()
    return a.customerName?.toLowerCase().includes(q) ||
      a.customerPhone?.toLowerCase().includes(q) ||
      a.service?.name?.toLowerCase().includes(q) ||
      a.stylist?.name?.toLowerCase().includes(q) ||
      a.notes?.toLowerCase().includes(q)
  })

  const handleDeleteService = async (svc: any) => {
    if (!confirm(`Delete "${svc.name}"? This will also delete all related appointments.`)) return
    try {
      await api.delete(`/api/v1/salon/services/${svc.id}`)
      toast.success("Service deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleDeleteStylist = async (st: any) => {
    if (!confirm(`Delete stylist "${st.name}"? Their appointments will be unassigned but not deleted.`)) return
    try {
      await api.delete(`/api/v1/salon/stylists/${st.id}`)
      toast.success("Stylist deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading Salon module…</div>
  }

  const s = dashboard?.summary || {}

  return (
    <div className="space-y-6">
      {/* Header with demo loader */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Salon &amp; Beauty Parlor Operations</div>
              <div className="text-sm text-muted-foreground">Manage services, stylists and appointments end-to-end. Bookings from your AI chatbot land here automatically.</div>
            </div>
          </div>
          <Button onClick={handleLoadDemo} disabled={seedLoading} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {seedLoading ? "Seeding…" : <><Sparkles className="w-4 h-4 mr-2" /> Load demo data</>}
          </Button>
        </CardContent>
      </Card>

      {/* Summary stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Services" value={s.totalServices || 0} icon={Scissors} accent />
        <StatCard label="Active Stylists" value={s.activeStylists || 0} icon={User} />
        <StatCard label="Today's Appts" value={s.bookedToday || 0} icon={Calendar} />
        <StatCard label="Total Revenue" value={`₹${Number(s.totalRevenue || 0).toLocaleString("en-IN")}`} icon={IndianRupee} />
      </div>

      {/* Revenue + Today detail cards */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><IndianRupee className="w-4 h-4" /> Revenue</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Number(s.totalRevenue || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">This month ₹{Number(s.monthRevenue || 0).toLocaleString("en-IN")} · avg ₹{Math.round(s.avgRevenue || 0).toLocaleString("en-IN")}/appt</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Calendar className="w-4 h-4" /> Today</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{s.bookedToday || 0}</div>
            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-green-600" />{s.completedToday || 0} completed</span>
              <span className="flex items-center gap-1"><XCircle className="w-3 h-3 text-red-500" />{s.cancelledToday || 0} cancelled</span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Sparkles className="w-4 h-4" /> Avg Service Price</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Math.round(s.avgServicePrice || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">From {s.totalServices || 0} services across {Object.keys(dashboard?.servicesByCategory || {}).length} categories</div>
          </CardContent>
        </Card>
      </div>

      {/* Appointment status pipeline */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Calendar className="w-4 h-4" /> Appointment Status Breakdown</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-stretch gap-2">
            {APPOINTMENT_STATUSES.map((st, i) => {
              const Icon = st === "booked" ? Clock : st === "completed" ? CheckCircle2 : st === "cancelled" ? XCircle : AlertCircle
              const count = dashboard?.appointmentsByStatus?.[st] || 0
              const total = s.totalAppointments || 1
              return (
                <div key={st} className="flex items-center gap-2 flex-1 min-w-[140px]">
                  <div className={cn("flex-1 rounded-xl border p-3", APPT_STATUS_COLORS[st])}>
                    <div className="flex items-center justify-between mb-1">
                      <Icon className="w-4 h-4" />
                      <span className="text-2xl font-bold">{count}</span>
                    </div>
                    <div className="text-[10px] uppercase tracking-wide font-medium">{APPT_STATUS_LABELS[st]}</div>
                    <div className="text-[10px] opacity-70">{Math.round((count / total) * 100)}% of total</div>
                  </div>
                  {i < APPOINTMENT_STATUSES.length - 1 && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="calendar">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="calendar"><Calendar className="w-4 h-4 mr-2" /> Calendar</TabsTrigger>
          <TabsTrigger value="appointments"><Clock className="w-4 h-4 mr-2" /> Appointments ({appointments.length})</TabsTrigger>
          <TabsTrigger value="revenue"><BarChart3 className="w-4 h-4 mr-2" /> Revenue</TabsTrigger>
          <TabsTrigger value="customers"><Users className="w-4 h-4 mr-2" /> Customers</TabsTrigger>
          <TabsTrigger value="services"><Scissors className="w-4 h-4 mr-2" /> Services ({services.length})</TabsTrigger>
          <TabsTrigger value="stylists"><User className="w-4 h-4 mr-2" /> Stylists ({stylists.length})</TabsTrigger>
          <TabsTrigger value="schedule"><Calendar className="w-4 h-4 mr-2" /> Schedule</TabsTrigger>
          <TabsTrigger value="inventory"><Package className="w-4 h-4 mr-2" /> Inventory</TabsTrigger>
          <TabsTrigger value="notifications"><Bell className="w-4 h-4 mr-2" /> Notifications</TabsTrigger>
        </TabsList>

        {/* Services tab */}
        <TabsContent value="services" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={searchSvc} onChange={(e) => setSearchSvc(e.target.value)} placeholder="Search service…" className="pl-8 w-56" />
              </div>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-44"><SelectValue placeholder="All categories" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <ServiceDialog
              open={serviceDialogOpen}
              onOpenChange={(o) => { setServiceDialogOpen(o); if (!o) setEditingService(null) }}
              editing={editingService}
              onSaved={() => { loadAll(); setServiceDialogOpen(false); setEditingService(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingService(null); setServiceDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Service
                </Button>
              }
            />
          </div>
          {filteredServices.length === 0 ? (
            <EmptyState icon={Scissors} title="No services yet" desc="Add services like Haircut, Facial, Manicure, Bridal Makeup. Or click 'Load demo data' to start with 7 sample services across Hair, Skin, Nails, Spa, Bridal and Makeup." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredServices.map(svc => {
                const Icon = CATEGORY_ICONS[svc.category] || Scissors
                return (
                  <Card key={svc.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-brand/10 text-brand">
                            <Icon className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="font-semibold text-sm">{svc.name}</div>
                            <Badge className={cn(CATEGORY_COLORS[svc.category], "text-[10px] mt-0.5")}>{svc.category}</Badge>
                          </div>
                        </div>
                        {!svc.isAvailable && <Badge variant="secondary" className="text-[10px]">Unavailable</Badge>}
                      </div>
                      {svc.description && <div className="text-xs text-muted-foreground line-clamp-2 mb-2">{svc.description}</div>}
                      <div className="flex items-center justify-between text-sm">
                        <div className="text-lg font-bold">₹{Number(svc.price).toLocaleString("en-IN")}</div>
                        <div className="text-xs text-muted-foreground flex items-center gap-2">
                          <span className="flex items-center gap-0.5"><Clock className="w-3 h-3" />{svc.duration} min</span>
                          <Badge variant="outline" className="text-[10px]">{GENDER_LABELS[svc.forGender] || svc.forGender}</Badge>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 mt-3 pt-3 border-t">
                        <Badge variant="outline" className="text-[10px]"><Calendar className="w-3 h-3 mr-0.5" />{svc._count?.appointments || 0} booked</Badge>
                        <div className="flex-1" />
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingService(svc); setServiceDialogOpen(true) }}>
                          <Pencil className="w-3 h-3 mr-1" /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteService(svc)}>
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* Stylists tab */}
        <TabsContent value="stylists" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input value={searchSty} onChange={(e) => setSearchSty(e.target.value)} placeholder="Search stylist / specialty…" className="pl-8 w-72" />
            </div>
            <StylistDialog
              open={stylistDialogOpen}
              onOpenChange={(o) => { setStylistDialogOpen(o); if (!o) setEditingStylist(null) }}
              editing={editingStylist}
              onSaved={() => { loadAll(); setStylistDialogOpen(false); setEditingStylist(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingStylist(null); setStylistDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Stylist
                </Button>
              }
            />
          </div>
          {filteredStylists.length === 0 ? (
            <EmptyState icon={User} title="No stylists yet" desc="Add your stylists with their specialties, ratings and working hours. Or click 'Load demo data' for 4 sample stylists." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredStylists.map(st => {
                const specs = parseJsonArray(st.specialties)
                const days = parseJsonArray(st.workingDays)
                return (
                  <Card key={st.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand">
                            <User className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="font-semibold text-sm">{st.name}</div>
                            <div className="flex items-center gap-1 text-xs">
                              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                              <span className="font-medium">{Number(st.rating).toFixed(1)}</span>
                            </div>
                          </div>
                        </div>
                        {!st.isActive && <Badge variant="secondary" className="text-[10px]">Inactive</Badge>}
                      </div>
                      {specs.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-2">
                          {specs.map((sp: string) => <Badge key={sp} variant="outline" className="text-[9px]">{sp}</Badge>)}
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground space-y-1">
                        {st.phone && <div className="flex items-center gap-1.5"><Phone className="w-3 h-3" />{st.phone}</div>}
                        {st.workingHours && <div className="flex items-center gap-1.5"><Clock className="w-3 h-3" />{st.workingHours}</div>}
                        {days.length > 0 && (
                          <div className="flex items-center gap-1.5">
                            <Calendar className="w-3 h-3" />
                            <div className="flex gap-0.5">
                              {ALL_DAYS.map(d => (
                                <span key={d} className={cn("text-[9px] px-1 py-0.5 rounded", days.includes(d) ? "bg-brand/10 text-brand font-medium" : "bg-muted text-muted-foreground/60")}>{d}</span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-3 pt-3 border-t">
                        <Badge variant="outline" className="text-[10px]"><Calendar className="w-3 h-3 mr-0.5" />{st._count?.appointments || 0} appts</Badge>
                        <div className="flex-1" />
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingStylist(st); setStylistDialogOpen(true) }}>
                          <Pencil className="w-3 h-3 mr-1" /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteStylist(st)}>
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* Appointments tab */}
        <TabsContent value="appointments" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={searchAppt} onChange={(e) => setSearchAppt(e.target.value)} placeholder="Search customer / phone / service…" className="pl-8 w-72" />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-44"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {APPOINTMENT_STATUSES.map(st => <SelectItem key={st} value={st}>{APPT_STATUS_LABELS[st]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <AppointmentDialog
              services={services}
              stylists={stylists}
              open={apptDialogOpen}
              onOpenChange={setApptDialogOpen}
              onSaved={() => { loadAll(); setApptDialogOpen(false) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setApptDialogOpen(true)}>
                  <Plus className="w-4 h-4 mr-2" /> New Appointment
                </Button>
              }
            />
          </div>
          {filteredAppts.length === 0 ? (
            <EmptyState icon={Calendar} title="No appointments" desc="Book your first appointment. Or click 'Load demo data' above for 8 sample appointments across all services & stylists." />
          ) : (
            <div className="space-y-2 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {filteredAppts.map(a => {
                const StIcon = CATEGORY_ICONS[a.service?.category] || Scissors
                const StatusIcon = APPT_STATUS_ICONS[a.status] || Clock
                return (
                  <Card key={a.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand shrink-0">
                            <StIcon className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm">{a.customerName}</span>
                              <Badge className={cn(APPT_STATUS_COLORS[a.status], "text-[10px]")}><StatusIcon className="w-2.5 h-2.5 mr-0.5" />{APPT_STATUS_LABELS[a.status]}</Badge>
                              {a.source && <Badge className={cn(SOURCE_COLORS[a.source], "text-[10px]")}><MessageSquare className="w-2.5 h-2.5 mr-0.5" />{SOURCE_LABELS[a.source] || a.source}</Badge>}
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                              <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{a.customerPhone}</span>
                              <span className="flex items-center gap-1"><Scissors className="w-3 h-3" />{a.service?.name}</span>
                              {a.service && <Badge variant="outline" className="text-[10px]">{a.service.category}</Badge>}
                              {a.stylist && <span className="flex items-center gap-1"><User className="w-3 h-3" />{a.stylist.name}</span>}
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                              <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{new Date(a.scheduledAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                              <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{a.duration} min</span>
                            </div>
                            {a.notes && <div className="text-xs text-muted-foreground mt-1 line-clamp-1 italic">"{a.notes}"</div>}
                          </div>
                        </div>
                        <div className="text-right shrink-0 flex flex-col items-end gap-1">
                          <div className="text-lg font-bold">₹{Number(a.price).toLocaleString("en-IN")}</div>
                          <Button size="sm" variant="outline" className="h-7" onClick={() => setSelectedAppt(a)}>
                            <ChevronRight className="w-3 h-3" /> Details
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* Calendar tab — open-salon-style day view with staff columns */}
        <TabsContent value="calendar" className="space-y-3">
          <SalonCalendarView me={me} />
        </TabsContent>

        {/* Revenue tab — Tangible-style metrics */}
        <TabsContent value="revenue" className="space-y-3">
          <SalonRevenueDashboard />
        </TabsContent>

        {/* Customers tab — pronto-style CRM */}
        <TabsContent value="customers" className="space-y-3">
          <SalonCustomersView />
        </TabsContent>

        {/* Schedule tab — per-stylist weekly schedule editor */}
        <TabsContent value="schedule" className="space-y-3">
          <SalonScheduleView />
        </TabsContent>

        {/* Inventory tab — pronto-style product inventory + low-stock alerts */}
        <TabsContent value="inventory" className="space-y-3">
          <SalonInventoryView />
        </TabsContent>

        {/* Notifications tab — audit log of WhatsApp messages + alerts */}
        <TabsContent value="notifications" className="space-y-3">
          <SalonNotificationsView />
        </TabsContent>
      </Tabs>

      {/* Detail dialog */}
      <AppointmentDetailDialog
        appointment={selectedAppt}
        onClose={() => setSelectedAppt(null)}
        onSaved={loadAll}
      />
    </div>
  )
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function parseJsonArray(raw: any): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

// handleDeleteService and handleDeleteStylist are defined inside SalonTab below
// so they can call loadAll() to refresh after delete.

// ─── Service Add/Edit Dialog ────────────────────────────────────────────────
function ServiceDialog({
  open, onOpenChange, editing, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const [form, setForm] = useState({
    name: "", category: "Hair" as string, description: "", duration: 30, price: 0,
    isAvailable: true, forGender: "all",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name || "",
        category: editing.category || "Hair",
        description: editing.description || "",
        duration: editing.duration || 30,
        price: editing.price || 0,
        isAvailable: editing.isAvailable ?? true,
        forGender: editing.forGender || "all",
      })
    } else {
      setForm({ name: "", category: "Hair", description: "", duration: 30, price: 0, isAvailable: true, forGender: "all" })
    }
  }, [editing, open])

  const handleSave = async () => {
    if (!form.name || !form.duration || form.price < 0) {
      toast.error("Name, duration & price are required")
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await api.patch(`/api/v1/salon/services/${editing.id}`, form)
        toast.success("Service updated!")
      } else {
        await api.post("/api/v1/salon/services", form)
        toast.success("Service added!")
      }
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Scissors className="w-4 h-4" /> {editing ? "Edit Service" : "Add Service"}</DialogTitle>
          <DialogDescription>Service name must be unique per category within your salon.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Service Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Haircut & Style" />
          </div>
          <div className="space-y-1.5">
            <Label>Category *</Label>
            <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CATEGORIES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Target Gender</Label>
            <Select value={form.forGender} onValueChange={(v) => setForm({ ...form, forGender: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="female">Female</SelectItem>
                <SelectItem value="male">Male</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Duration (minutes) *</Label>
            <Input type="number" value={form.duration} onChange={(e) => setForm({ ...form, duration: parseInt(e.target.value) || 0 })} placeholder="45" />
          </div>
          <div className="space-y-1.5">
            <Label>Price (₹) *</Label>
            <Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })} placeholder="350" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="Wash, cut, and blow-dry style by senior stylist." />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" id="svcAvail" checked={form.isAvailable} onChange={(e) => setForm({ ...form, isAvailable: e.target.checked })} />
            <Label htmlFor="svcAvail">Service available for booking</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Add Service"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Stylist Add/Edit Dialog ────────────────────────────────────────────────
function StylistDialog({
  open, onOpenChange, editing, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const [form, setForm] = useState({
    name: "", phone: "", specialties: [] as string[], rating: 5.0,
    isActive: true, workingDays: [] as string[], workingHours: "09:00-19:00",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name || "",
        phone: editing.phone || "",
        specialties: parseJsonArray(editing.specialties),
        rating: editing.rating || 5.0,
        isActive: editing.isActive ?? true,
        workingDays: parseJsonArray(editing.workingDays),
        workingHours: editing.workingHours || "09:00-19:00",
      })
    } else {
      setForm({ name: "", phone: "", specialties: [], rating: 5.0, isActive: true, workingDays: [], workingHours: "09:00-19:00" })
    }
  }, [editing, open])

  const toggleArr = (arr: string[], v: string) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]

  const handleSave = async () => {
    if (!form.name) {
      toast.error("Stylist name is required")
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await api.patch(`/api/v1/salon/stylists/${editing.id}`, form)
        toast.success("Stylist updated!")
      } else {
        await api.post("/api/v1/salon/stylists", form)
        toast.success("Stylist added!")
      }
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><User className="w-4 h-4" /> {editing ? "Edit Stylist" : "Add Stylist"}</DialogTitle>
          <DialogDescription>Stylist name must be unique within your salon.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Priya Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Phone</Label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 98200 11223" />
          </div>
          <div className="space-y-1.5">
            <Label>Rating</Label>
            <Input type="number" step="0.1" min="0" max="5" value={form.rating} onChange={(e) => setForm({ ...form, rating: parseFloat(e.target.value) || 0 })} placeholder="4.9" />
          </div>
          <div className="space-y-1.5">
            <Label>Working Hours</Label>
            <Input value={form.workingHours} onChange={(e) => setForm({ ...form, workingHours: e.target.value })} placeholder="09:00-19:00" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Specialties</Label>
            <div className="flex flex-wrap gap-2">
              {COMMON_SPECIALTIES.map(sp => {
                const selected = form.specialties.includes(sp)
                return (
                  <button key={sp} type="button" onClick={() => setForm({ ...form, specialties: toggleArr(form.specialties, sp) })} className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-brand text-brand-foreground border-brand" : "bg-background border-border")}>
                    {sp}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Working Days</Label>
            <div className="flex flex-wrap gap-2">
              {ALL_DAYS.map(d => {
                const selected = form.workingDays.includes(d)
                return (
                  <button key={d} type="button" onClick={() => setForm({ ...form, workingDays: toggleArr(form.workingDays, d) })} className={cn("px-3 py-1 rounded-lg text-xs border", selected ? "bg-brand text-brand-foreground border-brand" : "bg-background border-border")}>
                    {d}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" id="styActive" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            <Label htmlFor="styActive">Stylist is active (available for booking)</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Add Stylist"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Appointment Create Dialog ──────────────────────────────────────────────
function AppointmentDialog({
  services, stylists, open, onOpenChange, onSaved, trigger, prefill,
}: {
  services: any[]
  stylists: any[]
  open: boolean
  onOpenChange: (o: boolean) => void
  onSaved: () => void
  trigger?: React.ReactNode
  prefill?: { stylistId?: string; startTime?: string; date: Date }
}) {
  const todayLocal = () => {
    const d = prefill?.date || new Date()
    if (prefill?.startTime) {
      const [h, m] = prefill.startTime.split(":").map(Number)
      d.setHours(h, m, 0, 0)
    } else {
      d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    }
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    return d.toISOString().slice(0, 16)
  }
  const [form, setForm] = useState({
    customerName: "", customerPhone: "", serviceId: "", stylistId: prefill?.stylistId || "_none",
    scheduledAt: todayLocal(), status: "booked", source: "walk-in", notes: "",
  })
  const [saving, setSaving] = useState(false)

  // Auto-pick first service when list arrives
  useEffect(() => {
    if (services.length && !form.serviceId) {
      setForm(f => ({ ...f, serviceId: services[0].id }))
    }
  }, [services])

  const selectedService = services.find(s => s.id === form.serviceId)
  const previewPrice = selectedService?.price || 0
  const previewDuration = selectedService?.duration || 0

  const handleSave = async () => {
    if (!form.customerName || !form.customerPhone || !form.serviceId || !form.scheduledAt) {
      toast.error("Customer name, phone, service & scheduled time are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/salon/appointments", {
        ...form,
        stylistId: form.stylistId === "_none" ? null : form.stylistId,
      })
      toast.success("Appointment booked!")
      onSaved()
      // Reset for next time
      setForm({ customerName: "", customerPhone: "", serviceId: services[0]?.id || "", stylistId: "_none", scheduledAt: todayLocal(), status: "booked", source: "walk-in", notes: "" })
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
          <DialogTitle className="flex items-center gap-2"><Calendar className="w-4 h-4" /> New Appointment</DialogTitle>
          <DialogDescription>Duration & price auto-fill from the selected service unless overridden.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Customer Name *</Label>
            <Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Sneha Patel" />
          </div>
          <div className="space-y-1.5">
            <Label>Customer Phone *</Label>
            <Input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="+91 98765 43210" />
          </div>
          <div className="space-y-1.5">
            <Label>Service *</Label>
            <Select value={form.serviceId} onValueChange={(v) => setForm({ ...form, serviceId: v })}>
              <SelectTrigger><SelectValue placeholder="Select service" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {services.length === 0 && <SelectItem value="_none" disabled>No services yet — add one first</SelectItem>}
                {services.map(svc => (
                  <SelectItem key={svc.id} value={svc.id}>{svc.name} · {svc.category} · ₹{Number(svc.price).toLocaleString("en-IN")}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Stylist</Label>
            <Select value={form.stylistId} onValueChange={(v) => setForm({ ...form, stylistId: v })}>
              <SelectTrigger><SelectValue placeholder="Any / unassigned" /></SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value="_none">Any / unassigned</SelectItem>
                {stylists.map(st => (
                  <SelectItem key={st.id} value={st.id}>{st.name} · ⭐ {Number(st.rating).toFixed(1)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Scheduled Date &amp; Time *</Label>
            <Input type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {APPOINTMENT_STATUSES.map(st => <SelectItem key={st} value={st}>{APPT_STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Source</Label>
            <Select value={form.source} onValueChange={(v) => setForm({ ...form, source: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="walk-in">Walk-in</SelectItem>
                <SelectItem value="phone">Phone</SelectItem>
                <SelectItem value="ai">AI Chatbot</SelectItem>
                <SelectItem value="website">Website</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Wants shoulder-length cut with layers..." />
          </div>
          <div className="sm:col-span-2 p-2 rounded-lg bg-brand/5 border border-brand/20 text-sm flex items-center justify-between">
            <span className="text-xs text-muted-foreground">Auto-filled from service:</span>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="text-[10px]"><Clock className="w-3 h-3 mr-0.5" />{previewDuration} min</Badge>
              <span className="font-bold">₹{Number(previewPrice).toLocaleString("en-IN")}</span>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Booking…" : "Book Appointment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Appointment Detail Dialog (with status quick-actions) ──────────────────
function AppointmentDetailDialog({
  appointment, onClose, onSaved,
}: {
  appointment: any | null
  onClose: () => void
  onSaved: () => void
}) {
  const [status, setStatus] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (appointment) setStatus(appointment.status)
  }, [appointment])

  if (!appointment) return null

  const handleUpdateStatus = async (newStatus: string) => {
    setSaving(true)
    try {
      await api.patch(`/api/v1/salon/appointments/${appointment.id}`, { status: newStatus })
      toast.success(`Marked as ${APPT_STATUS_LABELS[newStatus]}`)
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!confirm("Delete this appointment?")) return
    setSaving(true)
    try {
      await api.delete(`/api/v1/salon/appointments/${appointment.id}`)
      toast.success("Appointment deleted")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const StIcon = CATEGORY_ICONS[appointment.service?.category] || Scissors
  const StatusIcon = APPT_STATUS_ICONS[appointment.status] || Clock

  return (
    <Dialog open={!!appointment} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Calendar className="w-5 h-5" /> Appointment Details
          </DialogTitle>
          <DialogDescription>
            {appointment.customerName} · {new Date(appointment.scheduledAt).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {/* Status banner */}
          <div className={cn("p-3 rounded-lg flex items-center justify-between", APPT_STATUS_COLORS[appointment.status])}>
            <div className="flex items-center gap-2">
              <StatusIcon className="w-5 h-5" />
              <span className="font-medium">{APPT_STATUS_LABELS[appointment.status]}</span>
            </div>
            <Badge className={cn(SOURCE_COLORS[appointment.source], "text-[10px]")}>{SOURCE_LABELS[appointment.source] || appointment.source}</Badge>
          </div>

          {/* Service + stylist */}
          <div className="grid sm:grid-cols-2 gap-3">
            {appointment.service && (
              <div className="p-3 rounded-lg bg-secondary/50">
                <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><StIcon className="w-3 h-3" /> Service</div>
                <div className="font-medium text-sm">{appointment.service.name}</div>
                <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px]">{appointment.service.category}</Badge>
                  <span className="flex items-center gap-0.5"><Clock className="w-3 h-3" />{appointment.service.duration} min</span>
                  <span className="flex items-center gap-0.5"><IndianRupee className="w-3 h-3" />{Number(appointment.service.price).toLocaleString("en-IN")}</span>
                </div>
              </div>
            )}
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><User className="w-3 h-3" /> Stylist</div>
              {appointment.stylist ? (
                <>
                  <div className="font-medium text-sm">{appointment.stylist.name}</div>
                  <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                    <span className="font-medium">{Number(appointment.stylist.rating).toFixed(1)}</span>
                  </div>
                </>
              ) : <div className="text-sm text-muted-foreground">Any / unassigned</div>}
            </div>
          </div>

          {/* Customer info */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><User className="w-3 h-3" /> Customer</div>
              <div className="text-sm font-medium">{appointment.customerName}</div>
            </div>
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><Phone className="w-3 h-3" /> Phone</div>
              <div className="text-sm font-medium">{appointment.customerPhone}</div>
            </div>
          </div>

          {/* Scheduled + price */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><Calendar className="w-3 h-3" /> Scheduled</div>
              <div className="text-sm font-medium">{new Date(appointment.scheduledAt).toLocaleString("en-IN")}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{appointment.duration} minutes</div>
            </div>
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><IndianRupee className="w-3 h-3" /> Price</div>
              <div className="text-lg font-bold">₹{Number(appointment.price).toLocaleString("en-IN")}</div>
            </div>
          </div>

          {appointment.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{appointment.notes}</div>
            </div>
          )}

          {appointment.source === "ai" && (
            <div className="p-3 rounded-lg bg-brand/5 border border-brand/20">
              <div className="text-xs font-medium text-brand mb-1 flex items-center gap-1"><Sparkles className="w-3 h-3" /> Auto-booked from chatbot</div>
              <div className="text-xs text-muted-foreground">This appointment was automatically booked by the AI chatbot from a customer conversation.</div>
            </div>
          )}

          {/* Quick status actions */}
          <div className="space-y-2">
            <Label>Quick Status Actions</Label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {APPOINTMENT_STATUSES.map(st => {
                const Icon = st === "booked" ? Clock : st === "completed" ? CheckCircle2 : st === "cancelled" ? XCircle : AlertCircle
                return (
                  <Button
                    key={st}
                    size="sm"
                    variant={status === st ? "default" : "outline"}
                    onClick={() => handleUpdateStatus(st)}
                    disabled={saving || status === st}
                    className={cn(status === st && "bg-brand hover:bg-brand/90 text-brand-foreground")}
                  >
                    <Icon className="w-3 h-3 mr-1" /> {APPT_STATUS_LABELS[st]}
                  </Button>
                )
              })}
            </div>
          </div>

          <div className="flex justify-between pt-2 border-t">
            <Button variant="outline" size="sm" className="text-red-600 hover:text-red-700" onClick={handleDelete} disabled={saving}>
              <Trash2 className="w-3 h-3 mr-1" /> Delete
            </Button>
            <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── EmptyState helper ──────────────────────────────────────────────────────
function EmptyState({ icon: Icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <div className="text-center py-12">
      <Icon className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
      <div className="font-medium text-sm mb-1">{title}</div>
      <div className="text-sm text-muted-foreground max-w-md mx-auto">{desc}</div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW: CALENDAR (open-salon-style day view with staff columns)
// ═══════════════════════════════════════════════════════════════════════════

function SalonCalendarView({ me }: { me: MeResponse }) {
  const [date, setDate] = useState(new Date())
  const [calendar, setCalendar] = useState<{
    stylists: DayStylist[]
    appointments: DayAppointmentView[]
    blockedSlots: DayBlockedSlotView[]
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [services, setServices] = useState<any[]>([])
  const [bookingOpen, setBookingOpen] = useState(false)
  const [bookingPrefill, setBookingPrefill] = useState<{ stylistId?: string; startTime?: string; date: Date }>({ date })
  const [selectedAppt, setSelectedAppt] = useState<DayAppointmentView | null>(null)
  const [cancelOpen, setCancelOpen] = useState(false)

  const dateStr = date.toISOString().slice(0, 10)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<{ calendar: any }>(`/api/v1/salon/calendar?date=${dateStr}`),
      api.get<{ services: any[] }>("/api/v1/salon/services").catch(() => ({ services: [] })),
    ]).then(([c, s]) => {
      setCalendar(c.calendar)
      setServices(s.services || [])
    }).catch((e) => toast.error(e.message || "Failed to load calendar"))
      .finally(() => setLoading(false))
  }, [dateStr])

  useEffect(() => { load() }, [load])

  const shiftDate = (delta: number) => {
    const d = new Date(date)
    d.setDate(d.getDate() + delta)
    setDate(d)
  }

  const handleSlotClick = (stylistId: string, startTime: string) => {
    setBookingPrefill({ stylistId, startTime, date })
    setBookingOpen(true)
  }

  return (
    <div className="space-y-3">
      {/* Date navigation */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => shiftDate(-1)}><ChevronLeft className="w-4 h-4" /></Button>
          <Button size="sm" variant="outline" onClick={() => setDate(new Date())}>Today</Button>
          <Button size="sm" variant="outline" onClick={() => shiftDate(1)}><ChevronRight className="w-4 h-4" /></Button>
          <Input
            type="date"
            value={dateStr}
            onChange={(e) => e.target.value ? setDate(new Date(e.target.value)) : null}
            className="w-40"
          />
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="bg-brand/5 text-brand border-brand/30">
            <Calendar className="w-3 h-3 mr-1" />
            {date.toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "short", year: "numeric" })}
          </Badge>
          <Button size="sm" variant="outline" onClick={load}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
          </Button>
          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setBookingPrefill({ date }); setBookingOpen(true) }}>
            <Plus className="w-4 h-4 mr-1" /> New Appointment
          </Button>
        </div>
      </div>

      {loading || !calendar ? (
        <Card><CardContent className="p-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-muted-foreground" /></CardContent></Card>
      ) : (
        <>
          <SalonDayCalendar
            stylists={calendar.stylists}
            appointments={calendar.appointments}
            blockedSlots={calendar.blockedSlots}
            date={date}
            onSlotClick={handleSlotClick}
            onAppointmentClick={(a) => setSelectedAppt(a)}
            onBlockClick={(b) => toast.info(`Blocked: ${b.reason || "Unavailable"}`)}
          />

          {/* Day summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <Card><CardContent className="p-3 text-center">
              <div className="text-xs text-muted-foreground">Today's appointments</div>
              <div className="text-xl font-bold">{calendar.appointments.length}</div>
            </CardContent></Card>
            <Card><CardContent className="p-3 text-center">
              <div className="text-xs text-muted-foreground">Working stylists</div>
              <div className="text-xl font-bold">{calendar.stylists.filter((s: DayStylist) => s.isWorking).length}</div>
            </CardContent></Card>
            <Card><CardContent className="p-3 text-center">
              <div className="text-xs text-muted-foreground">Blocked slots</div>
              <div className="text-xl font-bold">{calendar.blockedSlots.length}</div>
            </CardContent></Card>
            <Card><CardContent className="p-3 text-center">
              <div className="text-xs text-muted-foreground">Estimated revenue</div>
              <div className="text-xl font-bold text-emerald-700">₹{calendar.appointments.filter((a: DayAppointmentView) => a.paymentStatus !== "free").reduce((sum: number, a: DayAppointmentView) => sum + a.price, 0).toLocaleString("en-IN")}</div>
            </CardContent></Card>
          </div>
        </>
      )}

      {/* Booking dialog */}
      <AppointmentDialog
        open={bookingOpen}
        onOpenChange={(o) => { setBookingOpen(o); if (!o) load() }}
        services={services}
        stylists={calendar?.stylists || []}
        prefill={bookingPrefill}
      />

      {/* Cancellation modal */}
      {selectedAppt && (
        <SalonCancellationModal
          open={!!selectedAppt}
          onOpenChange={(o) => !o && setSelectedAppt(null)}
          appointmentId={selectedAppt.id}
          customerName={selectedAppt.customerName}
          serviceName={selectedAppt.serviceName}
          scheduledAt={selectedAppt.scheduledAt}
          onCanceled={() => { setSelectedAppt(null); load() }}
        />
      )}
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW: CUSTOMERS (pronto-style CRM)
// ═══════════════════════════════════════════════════════════════════════════

function SalonCustomersView() {
  const [customers, setCustomers] = useState<any[]>([])
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<any | null>(null)
  const [newOpen, setNewOpen] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ customers: any[] }>(`/api/v1/salon/customers?search=${encodeURIComponent(search)}&limit=50`)
      .then((r) => setCustomers(r.customers || []))
      .catch((e) => toast.error(e.message || "Failed to load customers"))
      .finally(() => setLoading(false))
  }, [search])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, phone, email…" className="pl-8 w-72" />
        </div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setNewOpen(true)}>
          <Plus className="w-4 h-4 mr-2" /> Add Customer
        </Button>
      </div>

      {loading ? (
        <Card><CardContent className="p-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-muted-foreground" /></CardContent></Card>
      ) : customers.length === 0 ? (
        <EmptyState icon={Users} title="No customers yet" desc="Add customers manually or they'll be auto-created when an appointment is booked." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y">
              {customers.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelected(c)}
                  className="w-full text-left p-3 hover:bg-accent/30 transition-colors flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-full bg-brand/10 text-brand flex items-center justify-center font-medium text-sm">
                    {(c.name || c.phone).charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{c.name || "Unnamed"}</div>
                    <div className="text-xs text-muted-foreground">{c.phone} · {c.totalVisits} visits</div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-semibold">₹{Math.round(c.lifetimeValue || 0).toLocaleString("en-IN")}</div>
                    {c.lastVisitAt && <div className="text-[10px] text-muted-foreground">Last: {new Date(c.lastVisitAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}</div>}
                  </div>
                  {c.birthday && <Cake className="w-4 h-4 text-pink-500" />}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* New customer dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Customer</DialogTitle>
            <DialogDescription>Create a new customer record.</DialogDescription>
          </DialogHeader>
          <SalonCustomerForm onSaved={() => { setNewOpen(false); load() }} />
        </DialogContent>
      </Dialog>

      {/* Customer detail dialog */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.name || "Customer"}</DialogTitle>
            <DialogDescription>{selected?.phone}</DialogDescription>
          </DialogHeader>
          {selected && <SalonCustomerDetail customer={selected} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SalonCustomerForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState({
    phone: "", name: "", email: "", birthday: "", gender: "all", notes: "",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.phone.trim()) { toast.error("Phone is required"); return }
    setSaving(true)
    try {
      await api.post("/api/v1/salon/customers", {
        phone: form.phone,
        name: form.name || null,
        email: form.email || null,
        birthday: form.birthday || null,
        gender: form.gender !== "all" ? form.gender : null,
        notes: form.notes || null,
      })
      toast.success("Customer added")
      onSaved()
    } catch (e: any) { toast.error(e.message || "Failed") } finally { setSaving(false) }
  }

  return (
    <div className="space-y-3 py-2">
      <div>
        <Label>Phone *</Label>
        <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="9876543210" />
      </div>
      <div>
        <Label>Name</Label>
        <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Priya Sharma" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label>Email</Label>
          <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="priya@example.com" />
        </div>
        <div>
          <Label>Birthday</Label>
          <Input type="date" value={form.birthday} onChange={(e) => setForm({ ...form, birthday: e.target.value })} />
        </div>
      </div>
      <div>
        <Label>Notes</Label>
        <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Allergies, preferences, special requests…" rows={2} />
      </div>
      <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
        {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
        Save Customer
      </Button>
    </div>
  )
}

function SalonCustomerDetail({ customer }: { customer: any }) {
  const [detail, setDetail] = useState<any>(null)
  useEffect(() => {
    api.get<{ customer: any }>(`/api/v1/salon/customers/${customer.id}`).then((r) => setDetail(r.customer)).catch(() => {})
  }, [customer.id])

  if (!detail) return <div className="py-4"><Loader2 className="w-6 h-6 animate-spin mx-auto" /></div>

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        <Card><CardContent className="p-3 text-center">
          <div className="text-xs text-muted-foreground">Total Visits</div>
          <div className="text-xl font-bold">{detail.totalVisits}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 text-center">
          <div className="text-xs text-muted-foreground">Lifetime Value</div>
          <div className="text-xl font-bold text-emerald-700">₹{Math.round(detail.lifetimeValue || 0).toLocaleString("en-IN")}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 text-center">
          <div className="text-xs text-muted-foreground">Last Visit</div>
          <div className="text-sm font-semibold">
            {detail.lastVisitAt ? new Date(detail.lastVisitAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—"}
          </div>
        </CardContent></Card>
      </div>

      {detail.email && (
        <div className="text-xs"><span className="text-muted-foreground">Email:</span> {detail.email}</div>
      )}
      {detail.birthday && (
        <div className="text-xs flex items-center gap-1">
          <Cake className="w-3 h-3 text-pink-500" />
          <span className="text-muted-foreground">Birthday:</span> {new Date(detail.birthday).toLocaleDateString("en-IN", { day: "2-digit", month: "long" })}
        </div>
      )}
      {detail.notes && (
        <div className="text-xs p-2 rounded bg-muted/30">
          <div className="text-muted-foreground mb-1">Notes:</div>
          {detail.notes}
        </div>
      )}

      <div>
        <div className="text-sm font-medium mb-2">Recent Appointments</div>
        {detail.appointments?.length === 0 ? (
          <div className="text-xs text-muted-foreground">No appointments yet.</div>
        ) : (
          <div className="space-y-1 max-h-60 overflow-y-auto scroll-thin">
            {detail.appointments?.slice(0, 20).map((a: any) => (
              <div key={a.id} className="text-xs p-2 rounded border bg-card flex items-center justify-between">
                <div>
                  <div className="font-medium">{a.service.name}</div>
                  <div className="text-muted-foreground">{new Date(a.scheduledAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
                </div>
                <div className="text-right">
                  <Badge variant="outline" className="text-[10px]">{a.status}</Badge>
                  <div className="text-[10px] text-muted-foreground mt-0.5">₹{a.price}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW: SCHEDULE (per-stylist weekly schedule editor)
// ═══════════════════════════════════════════════════════════════════════════

const DAYS_OF_WEEK = [
  { idx: 0, name: "Sunday" },
  { idx: 1, name: "Monday" },
  { idx: 2, name: "Tuesday" },
  { idx: 3, name: "Wednesday" },
  { idx: 4, name: "Thursday" },
  { idx: 5, name: "Friday" },
  { idx: 6, name: "Saturday" },
]

function SalonScheduleView() {
  const [stylists, setStylists] = useState<any[]>([])
  const [selectedStylist, setSelectedStylist] = useState<string | null>(null)
  const [schedules, setSchedules] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const loadStylists = useCallback(() => {
    api.get<{ stylists: any[] }>("/api/v1/salon/stylists").then((r) => {
      setStylists(r.stylists || [])
      if (r.stylists?.[0] && !selectedStylist) setSelectedStylist(r.stylists[0].id)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [selectedStylist])

  const loadSchedules = useCallback(() => {
    if (!selectedStylist) return
    api.get<{ schedules: any[] }>(`/api/v1/salon/work-schedules?stylistId=${selectedStylist}`).then((r) => {
      setSchedules(r.schedules || [])
    }).catch(() => {})
  }, [selectedStylist])

  useEffect(() => { loadStylists() }, [loadStylists])
  useEffect(() => { loadSchedules() }, [loadSchedules])

  const getScheduleForDay = (dayIdx: number) => schedules.find(s => s.dayOfWeek === dayIdx)

  const handleSaveDay = async (dayIdx: number, data: any) => {
    if (!selectedStylist) return
    setSaving(true)
    try {
      await api.post("/api/v1/salon/work-schedules", { stylistId: selectedStylist, dayOfWeek: dayIdx, ...data })
      toast.success(`${DAYS_OF_WEEK[dayIdx].name} schedule saved`)
      loadSchedules()
    } catch (e: any) { toast.error(e.message || "Failed") } finally { setSaving(false) }
  }

  const handleDeleteDay = async (dayIdx: number) => {
    const s = getScheduleForDay(dayIdx)
    if (!s) return
    setSaving(true)
    try {
      await api.delete(`/api/v1/salon/work-schedules/${s.id}`)
      toast.success("Schedule deleted")
      loadSchedules()
    } catch (e: any) { toast.error(e.message || "Failed") } finally { setSaving(false) }
  }

  if (loading) return <Card><CardContent className="p-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-muted-foreground" /></CardContent></Card>

  if (stylists.length === 0) return <EmptyState icon={User} title="No stylists yet" desc="Add stylists in the Stylists tab first." />

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="p-3">
          <div className="flex items-center gap-2">
            <Label className="text-sm">Stylist:</Label>
            <Select value={selectedStylist || ""} onValueChange={setSelectedStylist}>
              <SelectTrigger className="w-64"><SelectValue placeholder="Select stylist…" /></SelectTrigger>
              <SelectContent>
                {stylists.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {DAYS_OF_WEEK.map((day) => {
          const sched = getScheduleForDay(day.idx)
          return (
            <SalonDayScheduleCard
              key={day.idx}
              day={day}
              schedule={sched}
              saving={saving}
              onSave={(data) => handleSaveDay(day.idx, data)}
              onDelete={() => handleDeleteDay(day.idx)}
            />
          )
        })}
      </div>
    </div>
  )
}

function SalonDayScheduleCard({ day, schedule, saving, onSave, onDelete }: {
  day: { idx: number; name: string }
  schedule: any
  saving: boolean
  onSave: (data: any) => void
  onDelete: () => void
}) {
  const [startTime, setStartTime] = useState(schedule?.startTime || "09:00")
  const [endTime, setEndTime] = useState(schedule?.endTime || "18:00")
  const [isDayOff, setIsDayOff] = useState(schedule?.isDayOff || false)
  const [breakStart, setBreakStart] = useState(schedule?.breakStart || "")
  const [breakEnd, setBreakEnd] = useState(schedule?.breakEnd || "")

  useEffect(() => {
    setStartTime(schedule?.startTime || "09:00")
    setEndTime(schedule?.endTime || "18:00")
    setIsDayOff(schedule?.isDayOff || false)
    setBreakStart(schedule?.breakStart || "")
    setBreakEnd(schedule?.breakEnd || "")
  }, [schedule])

  return (
    <Card className={cn(isDayOff && "opacity-60")}>
      <CardHeader className="pb-2 pt-3">
        <CardTitle className="text-sm flex items-center justify-between">
          {day.name}
          {schedule && <Badge variant="outline" className="text-[10px] bg-brand/10 text-brand">Configured</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={isDayOff} onChange={(e) => setIsDayOff(e.target.checked)} className="w-3 h-3" />
          Day off
        </label>
        {!isDayOff && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-[10px]">Start</Label>
                <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px]">End</Label>
                <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="h-8 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-[10px]">Lunch start</Label>
                <Input type="time" value={breakStart} onChange={(e) => setBreakStart(e.target.value)} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-[10px]">Lunch end</Label>
                <Input type="time" value={breakEnd} onChange={(e) => setBreakEnd(e.target.value)} className="h-8 text-xs" />
              </div>
            </div>
          </>
        )}
        <div className="flex gap-2 pt-1">
          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground h-7 text-xs" disabled={saving} onClick={() => onSave({ startTime, endTime, isDayOff, breakStart: breakStart || null, breakEnd: breakEnd || null })}>
            {saving ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : null}
            Save
          </Button>
          {schedule && (
            <Button size="sm" variant="outline" className="h-7 text-xs text-red-600 border-red-200 hover:bg-red-50" onClick={onDelete} disabled={saving}>
              <Trash2 className="w-3 h-3" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW: INVENTORY (pronto-style product inventory + low-stock alerts)
// ═══════════════════════════════════════════════════════════════════════════

function SalonInventoryView() {
  const [products, setProducts] = useState<any[]>([])
  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<"all" | "low">("all")
  const [loading, setLoading] = useState(true)
  const [newOpen, setNewOpen] = useState(false)
  const [stockMove, setStockMove] = useState<{ product: any } | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    const path = filter === "low" ? "/api/v1/salon/products?lowStock=true" : `/api/v1/salon/products?search=${encodeURIComponent(search)}`
    api.get<{ products: any[] }>(path).then((r) => setProducts(r.products || [])).catch((e) => toast.error(e.message)).finally(() => setLoading(false))
  }, [search, filter])

  useEffect(() => { load() }, [load])

  const lowStockCount = products.filter(p => p.quantity <= p.lowStockThreshold).length

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product, brand, SKU, barcode…" className="pl-8 w-56" />
          </div>
          <Select value={filter} onValueChange={(v) => setFilter(v as any)}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All products</SelectItem>
              <SelectItem value="low">Low stock only</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setNewOpen(true)}>
          <Plus className="w-4 h-4 mr-2" /> Add Product
        </Button>
      </div>

      {lowStockCount > 0 && (
        <Card className="border-amber-300 bg-amber-50/30">
          <CardContent className="p-3 flex items-center gap-2 text-sm">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span className="text-amber-900"><strong>{lowStockCount}</strong> products are at or below their low-stock threshold.</span>
            <Button size="sm" variant="outline" className="ml-auto h-7 text-xs" onClick={() => setFilter("low")}>View low stock</Button>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <Card><CardContent className="p-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-muted-foreground" /></CardContent></Card>
      ) : products.length === 0 ? (
        <EmptyState icon={Package} title="No products" desc="Add salon products like shampoos, hair colors, styling creams. Low-stock alerts will fire automatically." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y">
              {products.map((p) => {
                const lowStock = p.quantity <= p.lowStockThreshold
                return (
                  <div key={p.id} className="p-3 flex items-center gap-3">
                    <div className={cn("w-10 h-10 rounded-lg flex items-center justify-center", lowStock ? "bg-red-100 text-red-700" : "bg-brand/10 text-brand")}>
                      <Package className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.brand && <span>{p.brand} · </span>}
                        {p.category && <span>{p.category} · </span>}
                        <span>SKU: {p.sku || "—"}</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={cn("text-sm font-bold", lowStock ? "text-red-600" : "")}>{p.quantity} {p.unit}</div>
                      <div className="text-[10px] text-muted-foreground">Threshold: {p.lowStockThreshold}</div>
                    </div>
                    {p.sellPrice && <div className="text-sm font-semibold">₹{p.sellPrice}</div>}
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setStockMove({ product: p })}>
                      <ShoppingBag className="w-3 h-3 mr-1" /> Stock
                    </Button>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* New product dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Product</DialogTitle><DialogDescription>Create a new salon product.</DialogDescription></DialogHeader>
          <SalonProductForm onSaved={() => { setNewOpen(false); load() }} />
        </DialogContent>
      </Dialog>

      {/* Stock movement dialog */}
      <Dialog open={!!stockMove} onOpenChange={(o) => !o && setStockMove(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stock Movement — {stockMove?.product.name}</DialogTitle>
            <DialogDescription>Record stock in/out/adjustment.</DialogDescription>
          </DialogHeader>
          {stockMove && <SalonStockMovementForm product={stockMove.product} onSaved={() => { setStockMove(null); load() }} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SalonProductForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState({
    name: "", brand: "", category: "Hair Color", sku: "", barcode: "", unit: "pcs",
    quantity: 0, lowStockThreshold: 5, costPrice: 0, sellPrice: 0, reorderQty: 10, supplier: "",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error("Name is required"); return }
    setSaving(true)
    try {
      await api.post("/api/v1/salon/products", form)
      toast.success("Product added")
      onSaved()
    } catch (e: any) { toast.error(e.message || "Failed") } finally { setSaving(false) }
  }

  return (
    <div className="space-y-3 py-2">
      <div>
        <Label>Name *</Label>
        <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="L'Oreal Hair Color Tube" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><Label>Brand</Label><Input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="L'Oreal" /></div>
        <div>
          <Label>Category</Label>
          <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {["Hair Color", "Shampoo", "Conditioner", "Styling", "Skin Care", "Tools", "Other"].map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><Label>SKU</Label><Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="LOREAL-HC-001" /></div>
        <div><Label>Barcode</Label><Input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} /></div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div><Label>Quantity</Label><Input type="number" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} /></div>
        <div><Label>Low-stock threshold</Label><Input type="number" value={form.lowStockThreshold} onChange={(e) => setForm({ ...form, lowStockThreshold: Number(e.target.value) })} /></div>
        <div><Label>Reorder qty</Label><Input type="number" value={form.reorderQty} onChange={(e) => setForm({ ...form, reorderQty: Number(e.target.value) })} /></div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div><Label>Cost Price (₹)</Label><Input type="number" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: Number(e.target.value) })} /></div>
        <div><Label>Sell Price (₹)</Label><Input type="number" value={form.sellPrice} onChange={(e) => setForm({ ...form, sellPrice: Number(e.target.value) })} /></div>
      </div>
      <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
        {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
        Save Product
      </Button>
    </div>
  )
}

function SalonStockMovementForm({ product, onSaved }: { product: any; onSaved: () => void }) {
  const [type, setType] = useState<"in" | "out" | "adjustment">("in")
  const [quantity, setQuantity] = useState(1)
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post(`/api/v1/salon/products/${product.id}/stock-movement`, { type, quantity, note: note || undefined })
      toast.success("Stock updated")
      onSaved()
    } catch (e: any) { toast.error(e.message || "Failed") } finally { setSaving(false) }
  }

  return (
    <div className="space-y-3 py-2">
      <div className="text-xs text-muted-foreground">
        Current stock: <strong>{product.quantity} {product.unit}</strong> · Threshold: {product.lowStockThreshold}
      </div>
      <div>
        <Label>Type</Label>
        <Select value={type} onValueChange={(v) => setType(v as any)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="in">Stock In (purchase)</SelectItem>
            <SelectItem value="out">Stock Out (usage/sale)</SelectItem>
            <SelectItem value="adjustment">Adjustment (+/-)</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label>Quantity {type === "adjustment" && "(signed: -5 to subtract 5)"}</Label>
        <Input type="number" value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} />
      </div>
      <div>
        <Label>Note</Label>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason for movement…" rows={2} />
      </div>
      <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
        {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
        Record Movement
      </Button>
    </div>
  )
}

// ═══════════════════════════════════════════════════════════════════════════
// SUB-VIEW: NOTIFICATIONS (audit log of WhatsApp messages + alerts)
// ═══════════════════════════════════════════════════════════════════════════

const NOTIF_TYPE_META: Record<string, { label: string; color: string; icon: any }> = {
  confirm: { label: "Booking Confirmation", color: "bg-blue-100 text-blue-700", icon: CheckCircle2 },
  reminder_2h: { label: "2-Hour Reminder", color: "bg-amber-100 text-amber-700", icon: Clock },
  thankyou: { label: "Thank You", color: "bg-emerald-100 text-emerald-700", icon: Heart },
  reactivation: { label: "Re-activation (30d)", color: "bg-purple-100 text-purple-700", icon: RefreshCw },
  birthday: { label: "Birthday Greeting", color: "bg-pink-100 text-pink-700", icon: Cake },
  low_stock: { label: "Low-stock Alert", color: "bg-red-100 text-red-700", icon: AlertTriangle },
  owner_new_booking: { label: "Owner: New Booking", color: "bg-brand/20 text-brand", icon: Bell },
  owner_cancel: { label: "Owner: Cancellation", color: "bg-red-100 text-red-700", icon: Ban },
}

function SalonNotificationsView() {
  const [logs, setLogs] = useState<any[]>([])
  const [filter, setFilter] = useState<string>("all")
  const [loading, setLoading] = useState(true)

  const load = useCallback(() => {
    setLoading(true)
    const path = filter === "all" ? "/api/v1/salon/notifications?limit=100" : `/api/v1/salon/notifications?type=${filter}&limit=100`
    api.get<{ notifications: any[] }>(path).then((r) => setLogs(r.notifications || [])).catch(() => {}).finally(() => setLoading(false))
  }, [filter])

  useEffect(() => { load() }, [load])

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="p-3 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-brand" />
            <span className="text-sm font-medium">Notification Audit Log</span>
          </div>
          <div className="flex items-center gap-2">
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-48 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {Object.entries(NOTIF_TYPE_META).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={load}><RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh</Button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <Card><CardContent className="p-12 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto text-muted-foreground" /></CardContent></Card>
      ) : logs.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet" desc="Booking confirmations, reminders, birthday greetings, re-activation messages, and low-stock alerts will appear here." />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y max-h-[70vh] overflow-y-auto scroll-thin">
              {logs.map((log) => {
                const meta = NOTIF_TYPE_META[log.type] || { label: log.type, color: "bg-gray-100 text-gray-700", icon: Bell }
                const Icon = meta.icon
                return (
                  <div key={log.id} className="p-3 flex items-start gap-3">
                    <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", meta.color)}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className={cn("text-[10px]", meta.color)}>{meta.label}</Badge>
                        <Badge variant="outline" className="text-[10px]">{log.channel}</Badge>
                        {log.status === "failed" && <Badge variant="outline" className="text-[10px] bg-red-100 text-red-700">failed</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground mt-1 line-clamp-2">{log.message}</div>
                      <div className="text-[10px] text-muted-foreground mt-1">
                        Ref: <code className="bg-muted px-1 rounded text-[9px]">{log.refId}</code> · {new Date(log.sentAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
