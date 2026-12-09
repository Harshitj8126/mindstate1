"use client"

import { useEffect, useState } from "react"
import {
  Car, Wrench, Calendar, Gauge, Plus, Trash2, Pencil, IndianRupee,
  CheckCircle2, Clock, AlertCircle, User, Phone, Fuel, Settings,
  ChevronRight, Bike, Sparkles, FileText, History, CheckCheck,
  Truck, ClipboardList, ArrowRightCircle, Search,
  BarChart3, BellRing, Settings as SettingsIcon,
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

// ─── Status / priority / service-type constants ─────────────────────────────
const JOB_STATUSES = ["pending", "diagnosed", "in-progress", "completed", "delivered"] as const
type JobStatus = (typeof JOB_STATUSES)[number]

const JOB_STATUS_LABELS: Record<string, string> = {
  "pending": "Pending",
  "diagnosed": "Diagnosed",
  "in-progress": "In-Progress",
  "completed": "Completed",
  "delivered": "Delivered",
}

const JOB_STATUS_COLORS: Record<string, string> = {
  "pending": "bg-gray-100 text-gray-700",
  "diagnosed": "bg-blue-100 text-blue-700",
  "in-progress": "bg-amber-100 text-amber-700",
  "completed": "bg-green-100 text-green-700",
  "delivered": "bg-emerald-200 text-emerald-800",
}

const PRIORITY_COLORS: Record<string, string> = {
  "low": "bg-gray-100 text-gray-700",
  "normal": "bg-blue-100 text-blue-700",
  "high": "bg-amber-100 text-amber-700",
  "urgent": "bg-red-100 text-red-700",
}

const FUEL_COLORS: Record<string, string> = {
  "petrol": "bg-green-100 text-green-700",
  "diesel": "bg-amber-100 text-amber-700",
  "cng": "bg-blue-100 text-blue-700",
  "electric": "bg-purple-100 text-purple-700",
}

const SERVICE_TYPE_LABELS: Record<string, string> = {
  "periodic": "Periodic Service",
  "repair": "Repair",
  "accident": "Accident",
  "warranty": "Warranty",
  "custom": "Custom",
}

const SERVICE_TYPE_ICONS: Record<string, any> = {
  "periodic": Calendar,
  "repair": Wrench,
  "accident": AlertCircle,
  "warranty": CheckCircle2,
  "custom": Settings,
}

const MAKES = ["Maruti Suzuki", "Honda", "Hyundai", "Royal Enfield", "Bajaj", "Tata", "Mahindra", "Toyota", "TVS", "Hero", "KTM", "Volkswagen", "Skoda", "Ford"]

const VEHICLE_MODELS_BY_MAKE: Record<string, string[]> = {
  "Maruti Suzuki": ["Swift", "Swift Dzire", "Baleno", "WagonR", "Brezza", "Ertiga", "Alto", "Celerio"],
  "Honda": ["City", "Amaze", "WR-V", "Jazz", "Honda SP 125"],
  "Hyundai": ["Creta", "i20", "Verna", "Venue", "Grand i10 Nios", "Aura", "Alcazar"],
  "Royal Enfield": ["Classic 350", "Meteor 350", "Himalayan", "Bullet 350", "Interceptor 650"],
  "Bajaj": ["Pulsar NS200", "Pulsar 150", "Pulsar RS200", "Dominar 400", "Avenger 220", "CT 100"],
  "Tata": ["Nexon", "Tiago", "Altroz", "Harrier", "Safari", "Tigor EV"],
  "Mahindra": ["XUV700", "XUV300", "Scorpio", "Thar", "Bolero"],
  "Toyota": ["Innova Crysta", "Fortuner", "Glanza", "Urban Cruiser"],
  "TVS": ["Apache RTR 160", "Apache RR 310", "Jupiter", "Ntorq"],
  "Hero": ["Splendor Plus", "Passion Pro", "HF Deluxe", "Karizma XMR"],
  "KTM": ["Duke 200", "Duke 390", "Adventure 390"],
  "Volkswagen": ["Polo", "Vento", "Tiguan"],
  "Skoda": ["Slavia", "Kushaq", "Octavia"],
  "Ford": ["EcoSport", "Figo", "Endeavour"],
}

// ─── Demo seed data ─────────────────────────────────────────────────────────
const DEMO_VEHICLES = [
  { regNumber: "MH12 AB 1234", make: "Maruti Suzuki", model: "Swift", variant: "VXi", year: 2019, fuelType: "petrol", transmission: "manual", ownerName: "Rajesh Patil", ownerPhone: "+91 9876543210", odometer: 42350, nextServiceDue: new Date(Date.now() + 12 * 86400000).toISOString().slice(0, 10), notes: "Family car. Regular oil change due." },
  { regNumber: "MH14 DE 5678", make: "Honda", model: "City", variant: "ZX CVT", year: 2021, fuelType: "petrol", transmission: "automatic", ownerName: "Sunita Iyer", ownerPhone: "+91 9823456789", ownerEmail: "sunita.iyer@example.com", odometer: 28900, notes: "Brake pads squeaking. Customer prefers OEM parts." },
  { regNumber: "KA01 MN 9012", make: "Hyundai", model: "Creta", variant: "SX Diesel", year: 2020, fuelType: "diesel", transmission: "manual", ownerName: "Karthik Reddy", ownerPhone: "+91 9087678901", odometer: 61200, nextServiceDue: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), notes: "Clutch hard. Suspension noise on bad roads." },
  { regNumber: "DL08 RE 3456", make: "Royal Enfield", model: "Classic 350", variant: "Reborn", year: 2022, fuelType: "petrol", transmission: "manual", ownerName: "Amit Singh", ownerPhone: "+91 9810012345", odometer: 9800, notes: "Chain slack + rear tyre wear. Under warranty." },
  { regNumber: "GJ01 RJ 7890", make: "Bajaj", model: "Pulsar NS200", variant: "ABS", year: 2021, fuelType: "petrol", transmission: "manual", ownerName: "Hardik Mehta", ownerPhone: "+91 9988776655", odometer: 18750, notes: "Starting trouble in mornings. Battery weak." },
]

// ─── Main AutoTab component ─────────────────────────────────────────────────
export function AutoTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [vehicles, setVehicles] = useState<any[]>([])
  const [jobCards, setJobCards] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [vehicleDialogOpen, setVehicleDialogOpen] = useState(false)
  const [jobCardDialogOpen, setJobCardDialogOpen] = useState(false)
  const [selectedVehicle, setSelectedVehicle] = useState<any | null>(null)
  const [selectedJobCard, setSelectedJobCard] = useState<any | null>(null)
  const [seedLoading, setSeedLoading] = useState(false)
  const [searchVeh, setSearchVeh] = useState("")
  const [searchJob, setSearchJob] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/auto/dashboard").then(setDashboard).catch(() => {})
    api.get<{ vehicles: any[] }>("/api/v1/auto/vehicles").then((v) => setVehicles(v.vehicles)).catch(() => {})
    api.get<{ jobCards: any[] }>("/api/v1/auto/jobcards").then((j) => setJobCards(j.jobCards)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  const handleLoadDemo = async () => {
    setSeedLoading(true)
    let added = 0
    try {
      for (const v of DEMO_VEHICLES) {
        try {
          const res = await api.post<{ vehicle: any }>("/api/v1/auto/vehicles", v)
          added++
          // Add a sample job card for each new vehicle
          const sampleJobs = SAMPLE_JOB_TEMPLATES[added % SAMPLE_JOB_TEMPLATES.length] || SAMPLE_JOB_TEMPLATES[0]
          if (res.vehicle) {
            try {
              await api.post("/api/v1/auto/jobcards", {
                vehicleId: res.vehicle.id,
                ...sampleJobs,
              })
            } catch {}
          }
        } catch (err: any) {
          // Duplicate reg number = ignore
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
            return
          }
        }
      }
      toast.success(`Loaded ${added} demo vehicles with sample job cards.`)
      loadAll()
      onRefresh()
    } finally {
      setSeedLoading(false)
    }
  }

  const filteredVehicles = vehicles.filter(v => {
    if (!searchVeh) return true
    const q = searchVeh.toLowerCase()
    return (
      v.regNumber?.toLowerCase().includes(q) ||
      v.make?.toLowerCase().includes(q) ||
      v.model?.toLowerCase().includes(q) ||
      v.ownerName?.toLowerCase().includes(q) ||
      v.ownerPhone?.toLowerCase().includes(q)
    )
  })

  const filteredJobCards = jobCards.filter(j => {
    if (statusFilter !== "all" && j.status !== statusFilter) return false
    if (!searchJob) return true
    const q = searchJob.toLowerCase()
    return (
      j.jobCardNumber?.toLowerCase().includes(q) ||
      j.complaints?.toLowerCase().includes(q) ||
      j.diagnosis?.toLowerCase().includes(q) ||
      j.assignedTech?.toLowerCase().includes(q) ||
      j.vehicle?.regNumber?.toLowerCase().includes(q) ||
      j.vehicle?.ownerName?.toLowerCase().includes(q) ||
      j.vehicle?.ownerPhone?.toLowerCase().includes(q)
    )
  })

  if (loading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading Auto Service Centre…</div>
  }

  const s = dashboard?.summary || {}

  return (
    <div className="space-y-6">
      {/* Header with demo loader */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Car className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Auto Service Centre Operations</div>
              <div className="text-sm text-muted-foreground">Manage vehicles, job cards, parts & labour costs and full service history with a pending→delivered workflow.</div>
            </div>
          </div>
          <Button onClick={handleLoadDemo} disabled={seedLoading} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {seedLoading ? "Seeding…" : <><Sparkles className="w-4 h-4 mr-2" /> Load demo data</>}
          </Button>
        </CardContent>
      </Card>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Vehicles" value={s.totalVehicles || 0} icon={Car} accent />
        <StatCard label="Active Job Cards" value={(s.pendingJobCards || 0) + (s.inProgressJobCards || 0)} icon={Wrench} />
        <StatCard label="Completed Today" value={s.completedToday || 0} icon={CheckCircle2} />
        <StatCard label="Service Records" value={s.totalServiceRecords || 0} icon={History} />
      </div>

      {/* Revenue cards */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><IndianRupee className="w-4 h-4" /> Total Revenue</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Number(s.totalRevenue || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">From {s.totalJobCards || 0} job cards · avg ₹{Math.round(s.avgJobValue || 0).toLocaleString("en-IN")}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Wrench className="w-4 h-4" /> Labour Revenue</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Number(s.laborRevenue || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">This month ₹{Number(s.monthRevenue || 0).toLocaleString("en-IN")}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Gauge className="w-4 h-4" /> Parts Revenue</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Number(s.partsRevenue || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">Vehicles due for service in 14 days: {s.serviceDueSoon || 0}</div>
          </CardContent>
        </Card>
      </div>

      {/* Service pipeline visualization */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><ClipboardList className="w-4 h-4" /> Service Pipeline</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-stretch gap-2">
            {JOB_STATUSES.map((st, i) => {
              const Icon = st === "pending" ? Clock : st === "diagnosed" ? Search : st === "in-progress" ? Wrench : st === "completed" ? CheckCircle2 : Truck
              const count = dashboard?.jobCardsByStatus?.[st] || 0
              const total = s.totalJobCards || 1
              return (
                <div key={st} className="flex items-center gap-2 flex-1 min-w-[140px]">
                  <div className={cn("flex-1 rounded-xl border p-3", JOB_STATUS_COLORS[st])}>
                    <div className="flex items-center justify-between mb-1">
                      <Icon className="w-4 h-4" />
                      <span className="text-2xl font-bold">{count}</span>
                    </div>
                    <div className="text-[10px] uppercase tracking-wide font-medium">{JOB_STATUS_LABELS[st]}</div>
                    <div className="text-[10px] opacity-70">{Math.round((count / total) * 100)}% of total</div>
                  </div>
                  {i < JOB_STATUSES.length - 1 && <ArrowRightCircle className="w-4 h-4 text-muted-foreground shrink-0" />}
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="vehicles">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="vehicles"><Car className="w-4 h-4 mr-2" /> Vehicles ({vehicles.length})</TabsTrigger>
          <TabsTrigger value="jobcards"><Wrench className="w-4 h-4 mr-2" /> Job Cards ({jobCards.length})</TabsTrigger>
          <TabsTrigger value="history"><History className="w-4 h-4 mr-2" /> Service History ({dashboard?.summary?.totalServiceRecords || 0})</TabsTrigger>
          <TabsTrigger value="packages"><ClipboardList className="w-4 h-4 mr-2" /> Packages</TabsTrigger>
          <TabsTrigger value="bookings"><Calendar className="w-4 h-4 mr-2" /> Bookings</TabsTrigger>
          <TabsTrigger value="technicians"><User className="w-4 h-4 mr-2" /> Technicians</TabsTrigger>
          <TabsTrigger value="parts"><SettingsIcon className="w-4 h-4 mr-2" /> Spare Parts</TabsTrigger>
          <TabsTrigger value="estimates"><FileText className="w-4 h-4 mr-2" /> Estimates</TabsTrigger>
          <TabsTrigger value="reminders"><BellRing className="w-4 h-4 mr-2" /> Reminders</TabsTrigger>
          <TabsTrigger value="reports"><BarChart3 className="w-4 h-4 mr-2" /> Reports</TabsTrigger>
        </TabsList>

        {/* Vehicles tab */}
        <TabsContent value="vehicles" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input value={searchVeh} onChange={(e) => setSearchVeh(e.target.value)} placeholder="Search reg / owner / phone…" className="pl-8 w-72" />
            </div>
            <VehicleDialog onSaved={loadAll} trigger={
              <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Vehicle</Button>
            } />
          </div>
          {filteredVehicles.length === 0 ? (
            <EmptyState icon={Car} title="No vehicles yet" desc="Add your first vehicle, or click 'Load demo data' above to populate the module with sample Maruti, Honda, Hyundai, Royal Enfield and Bajaj vehicles." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredVehicles.map((v) => (
                <Card key={v.id} className="hover:border-brand/40 transition-colors cursor-pointer" onClick={() => setSelectedVehicle(v)}>
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-brand/10 text-brand">
                          {v.make === "Royal Enfield" || v.make === "Bajaj" || v.make === "KTM" || v.make === "TVS" || v.make === "Hero" ? <Bike className="w-5 h-5" /> : <Car className="w-5 h-5" />}
                        </div>
                        <div>
                          <div className="font-semibold text-sm">{v.make} {v.model}</div>
                          {v.variant && <div className="text-[11px] text-muted-foreground">{v.variant}{v.year ? ` · ${v.year}` : ""}</div>}
                        </div>
                      </div>
                      <Badge className={cn(FUEL_COLORS[v.fuelType] || "bg-gray-100 text-gray-700", "text-[10px]")}>{v.fuelType}</Badge>
                    </div>
                    <div className="font-mono text-base font-bold tracking-tight mb-2">{v.regNumber}</div>
                    <div className="text-xs text-muted-foreground space-y-1">
                      <div className="flex items-center gap-1.5"><User className="w-3 h-3" />{v.ownerName}</div>
                      <div className="flex items-center gap-1.5"><Phone className="w-3 h-3" />{v.ownerPhone}</div>
                      <div className="flex items-center gap-1.5"><Gauge className="w-3 h-3" />{Number(v.odometer).toLocaleString("en-IN")} km
                        {v.nextServiceDue && <span className="ml-1 text-amber-600">· next: {new Date(v.nextServiceDue).toLocaleDateString("en-IN")}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-3 pt-3 border-t">
                      <Badge variant="outline" className="text-[10px]"><Wrench className="w-3 h-3 mr-0.5" />{v._count?.jobCards || 0} jobs</Badge>
                      <Badge variant="outline" className="text-[10px]"><History className="w-3 h-3 mr-0.5" />{v._count?.serviceHistory || 0} services</Badge>
                      {v.transmission && <Badge variant="outline" className="text-[10px]">{v.transmission}</Badge>}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Job cards tab */}
        <TabsContent value="jobcards" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={searchJob} onChange={(e) => setSearchJob(e.target.value)} placeholder="Search job card / complaint / owner…" className="pl-8 w-72" />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-44"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {JOB_STATUSES.map(st => <SelectItem key={st} value={st}>{JOB_STATUS_LABELS[st]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <JobCardDialog vehicles={vehicles} onSaved={loadAll} trigger={
              <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> New Job Card</Button>
            } />
          </div>
          {filteredJobCards.length === 0 ? (
            <EmptyState icon={Wrench} title="No job cards" desc="Create a job card when a vehicle comes in for service. Track complaints, diagnosis, parts, labour, and progress through to delivery." />
          ) : (
            <div className="space-y-2 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {filteredJobCards.map((j) => {
                const StIcon = SERVICE_TYPE_ICONS[j.serviceType] || Settings
                const vehicle = j.vehicle
                return (
                  <Card key={j.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand shrink-0">
                            <StIcon className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-semibold text-sm">{j.jobCardNumber}</span>
                              <Badge className={cn(JOB_STATUS_COLORS[j.status], "text-[10px]")}>{JOB_STATUS_LABELS[j.status]}</Badge>
                              <Badge className={cn(PRIORITY_COLORS[j.priority] || "bg-gray-100 text-gray-700", "text-[10px]")}>{j.priority}</Badge>
                              <Badge variant="outline" className="text-[10px]">{SERVICE_TYPE_LABELS[j.serviceType] || j.serviceType}</Badge>
                            </div>
                            {vehicle && (
                              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 flex-wrap">
                                {vehicle.make === "Royal Enfield" || vehicle.make === "Bajaj" || vehicle.make === "KTM" ? <Bike className="w-3 h-3" /> : <Car className="w-3 h-3" />}
                                <span className="font-medium">{vehicle.regNumber}</span>
                                <span>· {vehicle.make} {vehicle.model}</span>
                                <span>· {vehicle.ownerName}</span>
                              </div>
                            )}
                            <div className="text-xs text-muted-foreground mt-1 line-clamp-2">
                              <span className="font-medium text-foreground">Complaint:</span> {j.complaints}
                            </div>
                            {j.diagnosis && (
                              <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                                <span className="font-medium text-foreground">Diagnosis:</span> {j.diagnosis}
                              </div>
                            )}
                            {j.assignedTech && <div className="text-xs text-muted-foreground mt-0.5">Tech: {j.assignedTech}</div>}
                          </div>
                        </div>
                        <div className="text-right shrink-0 flex flex-col items-end gap-1">
                          <div className="text-lg font-bold">₹{Number(j.totalAmount).toLocaleString("en-IN")}</div>
                          <div className="text-[10px] text-muted-foreground">L: ₹{Number(j.laborCharge).toLocaleString("en-IN")} · P: ₹{Number(j.partsTotal).toLocaleString("en-IN")}</div>
                          {j.estimatedDelivery && (
                            <Badge variant="outline" className="text-[10px]"><Calendar className="w-3 h-3 mr-0.5" />{new Date(j.estimatedDelivery).toLocaleDateString("en-IN")}</Badge>
                          )}
                          <Button size="sm" variant="outline" className="h-7 mt-1" onClick={() => setSelectedJobCard(j)}>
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

        {/* Service History tab */}
        <TabsContent value="history" className="space-y-4">
          {dashboard?.serviceHistory?.length === 0 ? (
            <EmptyState icon={History} title="No service history yet" desc="Service records are auto-created when a job card moves to 'Completed' status. Complete a job card to populate history." />
          ) : (
            <div className="space-y-2 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {dashboard?.serviceHistory?.map((r: any) => {
                const StIcon = SERVICE_TYPE_ICONS[r.serviceType] || Settings
                return (
                  <Card key={r.id}>
                    <CardContent className="p-4 flex items-center gap-3 flex-wrap">
                      <div className="flex items-center justify-center w-10 h-10 rounded-full bg-green-100 text-green-700 shrink-0">
                        <StIcon className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-sm font-semibold">{r.vehicle?.regNumber || "—"}</span>
                          <Badge variant="outline" className="text-[10px]">{SERVICE_TYPE_LABELS[r.serviceType] || r.serviceType}</Badge>
                          <span className="text-xs text-muted-foreground">{new Date(r.serviceDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                        </div>
                        {r.vehicle && (
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {r.vehicle.make} {r.vehicle.model} · {r.vehicle.ownerName}
                          </div>
                        )}
                        <div className="text-xs text-muted-foreground mt-0.5 line-clamp-1">{r.workSummary}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-bold">₹{Number(r.totalCost).toLocaleString("en-IN")}</div>
                        <div className="text-[10px] text-muted-foreground">{Number(r.odometer).toLocaleString("en-IN")} km</div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Service Packages tab ─────────────────────────────────────────── */}
        <TabsContent value="packages" className="space-y-4">
          <ServicePackagesSubTab />
        </TabsContent>

        {/* ─── Bookings tab ──────────────────────────────────────────────────── */}
        <TabsContent value="bookings" className="space-y-4">
          <BookingsSubTab />
        </TabsContent>

        {/* ─── Technicians tab ────────────────────────────────────────────────── */}
        <TabsContent value="technicians" className="space-y-4">
          <TechniciansSubTab />
        </TabsContent>

        {/* ─── Spare Parts tab ─────────────────────────────────────────────────── */}
        <TabsContent value="parts" className="space-y-4">
          <SparePartsSubTab />
        </TabsContent>

        {/* ─── Estimates tab ───────────────────────────────────────────────────── */}
        <TabsContent value="estimates" className="space-y-4">
          <EstimatesSubTab />
        </TabsContent>

        {/* ─── Reminders tab ───────────────────────────────────────────────────── */}
        <TabsContent value="reminders" className="space-y-4">
          <RemindersSubTab />
        </TabsContent>

        {/* ─── Reports tab ─────────────────────────────────────────────────────── */}
        <TabsContent value="reports" className="space-y-4">
          <ReportsSubTab />
        </TabsContent>
      </Tabs>

      {/* Detail dialogs */}
      <VehicleDetailDialog
        vehicle={selectedVehicle}
        onClose={() => setSelectedVehicle(null)}
        onSaved={loadAll}
      />
      <JobCardDetailDialog
        jobCard={selectedJobCard}
        onClose={() => setSelectedJobCard(null)}
        onSaved={loadAll}
      />
    </div>
  )
}

// ─── Sample job card templates (used by demo loader) ───────────────────────
const SAMPLE_JOB_TEMPLATES = [
  {
    serviceType: "periodic",
    complaints: "Periodic service due. Engine oil change, filter cleaning, brake check.",
    diagnosis: "Brake pads 60% worn. Air filter dirty. Engine oil due.",
    workDone: "Oil change with 3.5L 5W30 synthetic. Air filter cleaned. Brake pads cleaned & adjusted. General check OK.",
    laborCharge: 1800,
    partsTotal: 2450,
    priority: "normal",
    assignedTech: "Suresh Kumar",
    status: "in-progress",
    notes: "Customer wants call before delivery.",
  },
  {
    serviceType: "repair",
    complaints: "Brake squeaking noise from front left wheel. Battery weak.",
    diagnosis: "Front brake pads worn beyond limit. Battery voltage 11.8V.",
    workDone: "Replaced front brake pads. New Exide battery 12V 7Ah.",
    laborCharge: 600,
    partsTotal: 3200,
    priority: "high",
    assignedTech: "Imran Khan",
    status: "diagnosed",
    notes: "Inform customer of total estimate before proceeding.",
  },
  {
    serviceType: "periodic",
    complaints: "Chain slack, rear tyre wear. Fork oil seal leak suspected.",
    diagnosis: "Chain needs tightening + lubrication. Rear tyre 30% life remaining. Front fork oil seal OK.",
    workDone: "Chain tightened & lubed. Rear tyre inspected — recommend replace in 2000 km.",
    laborCharge: 450,
    partsTotal: 200,
    priority: "normal",
    assignedTech: "Suresh Kumar",
    status: "pending",
  },
  {
    serviceType: "repair",
    complaints: "Starting trouble in mornings. Headlight dim at idle.",
    diagnosis: "Battery weak. Spark plug fouled. Alternator output normal at 2000+ rpm.",
    workDone: "Replaced battery + spark plug. Tuned carburetor.",
    laborCharge: 350,
    partsTotal: 1850,
    priority: "normal",
    assignedTech: "Imran Khan",
    status: "pending",
  },
  {
    serviceType: "repair",
    complaints: "Suspension noise on bad roads. Clutch feels hard.",
    diagnosis: "Front shock absorbers leaking. Clutch cable frayed at the lever end.",
    workDone: "Replaced front shock absorbers (pair). New clutch cable installed.",
    laborCharge: 2200,
    partsTotal: 5800,
    priority: "high",
    assignedTech: "Suresh Kumar",
    status: "completed",
  },
]

// ─── Vehicle Add/Edit Dialog ───────────────────────────────────────────────
function VehicleDialog({ onSaved, trigger, vehicle }: { onSaved: () => void; trigger: React.ReactNode; vehicle?: any | null }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    regNumber: "", make: "", model: "", variant: "", year: new Date().getFullYear(),
    fuelType: "petrol", transmission: "manual", ownerName: "", ownerPhone: "",
    ownerEmail: "", odometer: 0, nextServiceDue: "", notes: "",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (vehicle) {
      setForm({
        regNumber: vehicle.regNumber || "",
        make: vehicle.make || "",
        model: vehicle.model || "",
        variant: vehicle.variant || "",
        year: vehicle.year || new Date().getFullYear(),
        fuelType: vehicle.fuelType || "petrol",
        transmission: vehicle.transmission || "manual",
        ownerName: vehicle.ownerName || "",
        ownerPhone: vehicle.ownerPhone || "",
        ownerEmail: vehicle.ownerEmail || "",
        odometer: vehicle.odometer || 0,
        nextServiceDue: vehicle.nextServiceDue ? new Date(vehicle.nextServiceDue).toISOString().slice(0, 10) : "",
        notes: vehicle.notes || "",
      })
      setOpen(true)
    }
  }, [vehicle])

  const handleMakeChange = (m: string) => {
    setForm({ ...form, make: m, model: VEHICLE_MODELS_BY_MAKE[m]?.[0] || "" })
  }

  const handleSave = async () => {
    if (!form.regNumber || !form.make || !form.model || !form.ownerName || !form.ownerPhone) {
      toast.error("Reg number, make, model, owner name & phone are required")
      return
    }
    setSaving(true)
    try {
      if (vehicle) {
        await api.patch(`/api/v1/auto/vehicles/${vehicle.id}`, form)
        toast.success("Vehicle updated!")
      } else {
        await api.post("/api/v1/auto/vehicles", form)
        toast.success("Vehicle added!")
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
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Car className="w-4 h-4" /> {vehicle ? "Edit Vehicle" : "Add Vehicle"}</DialogTitle>
          <DialogDescription>Register a vehicle (car or two-wheeler) in your service centre. Registration number must be unique per tenant.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Registration Number *</Label>
            <Input value={form.regNumber} onChange={(e) => setForm({ ...form, regNumber: e.target.value.toUpperCase() })} placeholder="MH12 AB 1234" />
          </div>
          <div className="space-y-1.5">
            <Label>Year</Label>
            <Input type="number" value={form.year} onChange={(e) => setForm({ ...form, year: parseInt(e.target.value) || 0 })} placeholder="2022" />
          </div>
          <div className="space-y-1.5">
            <Label>Make *</Label>
            <Select value={form.make} onValueChange={handleMakeChange}>
              <SelectTrigger><SelectValue placeholder="Maruti Suzuki" /></SelectTrigger>
              <SelectContent>
                {MAKES.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Model *</Label>
            <Select value={form.model} onValueChange={(v) => setForm({ ...form, model: v })} disabled={!form.make}>
              <SelectTrigger><SelectValue placeholder={form.make ? "Select model" : "Pick make first"} /></SelectTrigger>
              <SelectContent>
                {(VEHICLE_MODELS_BY_MAKE[form.make] || []).map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Variant</Label>
            <Input value={form.variant} onChange={(e) => setForm({ ...form, variant: e.target.value })} placeholder="VXi / ZX CVT / Classic 350 Reborn" />
          </div>
          <div className="space-y-1.5">
            <Label>Fuel Type</Label>
            <Select value={form.fuelType} onValueChange={(v) => setForm({ ...form, fuelType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="petrol">Petrol</SelectItem>
                <SelectItem value="diesel">Diesel</SelectItem>
                <SelectItem value="cng">CNG</SelectItem>
                <SelectItem value="electric">Electric</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Transmission</Label>
            <Select value={form.transmission} onValueChange={(v) => setForm({ ...form, transmission: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Manual</SelectItem>
                <SelectItem value="automatic">Automatic</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Odometer (km)</Label>
            <Input type="number" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: parseInt(e.target.value) || 0 })} placeholder="42350" />
          </div>
          <div className="space-y-1.5">
            <Label>Owner Name *</Label>
            <Input value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} placeholder="Rajesh Patil" />
          </div>
          <div className="space-y-1.5">
            <Label>Owner Phone *</Label>
            <Input value={form.ownerPhone} onChange={(e) => setForm({ ...form, ownerPhone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Owner Email</Label>
            <Input type="email" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} placeholder="raj@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Next Service Due</Label>
            <Input type="date" value={form.nextServiceDue} onChange={(e) => setForm({ ...form, nextServiceDue: e.target.value })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Customer preferences, history, special instructions..." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : vehicle ? "Save Changes" : "Add Vehicle"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Job Card Add Dialog ────────────────────────────────────────────────────
function JobCardDialog({ vehicles, onSaved, trigger }: { vehicles: any[]; onSaved: () => void; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    vehicleId: "", serviceType: "periodic", complaints: "", diagnosis: "", workDone: "",
    laborCharge: 0, partsTotal: 0, totalAmount: 0, priority: "normal", status: "pending",
    assignedTech: "", estimatedDelivery: "", notes: "",
  })
  const [saving, setSaving] = useState(false)

  const total = (form.totalAmount > 0 ? form.totalAmount : form.laborCharge + form.partsTotal)

  const handleSave = async () => {
    if (!form.vehicleId || !form.complaints) {
      toast.error("Vehicle and complaints are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/auto/jobcards", { ...form, totalAmount: total })
      toast.success("Job card created!")
      setOpen(false)
      setForm({ vehicleId: "", serviceType: "periodic", complaints: "", diagnosis: "", workDone: "", laborCharge: 0, partsTotal: 0, totalAmount: 0, priority: "normal", status: "pending", assignedTech: "", estimatedDelivery: "", notes: "" })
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
          <DialogTitle className="flex items-center gap-2"><Wrench className="w-4 h-4" /> New Job Card</DialogTitle>
          <DialogDescription>A unique job card number (e.g. JC-2025-0001) is auto-generated. Total amount auto-calculates from labour + parts unless overridden.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Vehicle *</Label>
            <Select value={form.vehicleId} onValueChange={(v) => setForm({ ...form, vehicleId: v })}>
              <SelectTrigger><SelectValue placeholder="Select vehicle" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {vehicles.length === 0 && <SelectItem value="_none" disabled>No vehicles yet</SelectItem>}
                {vehicles.map(v => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.regNumber} · {v.make} {v.model} · {v.ownerName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Service Type</Label>
            <Select value={form.serviceType} onValueChange={(v) => setForm({ ...form, serviceType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="periodic">Periodic Service</SelectItem>
                <SelectItem value="repair">Repair</SelectItem>
                <SelectItem value="accident">Accident</SelectItem>
                <SelectItem value="warranty">Warranty</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Complaints *</Label>
            <Textarea value={form.complaints} onChange={(e) => setForm({ ...form, complaints: e.target.value })} rows={3} placeholder="Customer complaints in their own words — e.g. 'Brake squeaking from front-left. AC not cooling enough.'" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Diagnosis (mechanic findings)</Label>
            <Textarea value={form.diagnosis} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} rows={2} placeholder="Front brake pads worn beyond limit. AC gas low. Battery voltage 11.8V." />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Work Done / Parts Used</Label>
            <Textarea value={form.workDone} onChange={(e) => setForm({ ...form, workDone: e.target.value })} rows={2} placeholder="Replaced front brake pads (Bosch). AC gas top-up 250g. General check OK." />
          </div>
          <div className="space-y-1.5">
            <Label>Labour Charge (₹)</Label>
            <Input type="number" value={form.laborCharge} onChange={(e) => setForm({ ...form, laborCharge: parseFloat(e.target.value) || 0 })} placeholder="1800" />
          </div>
          <div className="space-y-1.5">
            <Label>Parts Total (₹)</Label>
            <Input type="number" value={form.partsTotal} onChange={(e) => setForm({ ...form, partsTotal: parseFloat(e.target.value) || 0 })} placeholder="2450" />
          </div>
          <div className="space-y-1.5">
            <Label>Total Amount (₹) — leave 0 for auto</Label>
            <Input type="number" value={form.totalAmount} onChange={(e) => setForm({ ...form, totalAmount: parseFloat(e.target.value) || 0 })} placeholder="0 = auto-calc" />
          </div>
          <div className="space-y-1.5">
            <Label>Assigned Technician</Label>
            <Input value={form.assignedTech} onChange={(e) => setForm({ ...form, assignedTech: e.target.value })} placeholder="Suresh Kumar" />
          </div>
          <div className="space-y-1.5">
            <Label>Estimated Delivery</Label>
            <Input type="date" value={form.estimatedDelivery} onChange={(e) => setForm({ ...form, estimatedDelivery: e.target.value })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Call customer before delivery. OEM parts only. Use synthetic oil." />
          </div>
          <div className="sm:col-span-2 p-2 rounded-lg bg-brand/5 border border-brand/20 text-sm">
            Total amount: <span className="font-bold">₹{Number(total).toLocaleString("en-IN")}</span>
            <span className="text-xs text-muted-foreground ml-2">(labour ₹{Number(form.laborCharge).toLocaleString("en-IN")} + parts ₹{Number(form.partsTotal).toLocaleString("en-IN")})</span>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Creating…" : "Create Job Card"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Job Card Detail Dialog (status pipeline + edit + delete) ──────────────
function JobCardDetailDialog({ jobCard, onClose, onSaved }: { jobCard: any | null; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState("")
  const [form, setForm] = useState<any>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (jobCard) {
      setStatus(jobCard.status)
      setForm({
        serviceType: jobCard.serviceType,
        priority: jobCard.priority,
        complaints: jobCard.complaints || "",
        diagnosis: jobCard.diagnosis || "",
        workDone: jobCard.workDone || "",
        laborCharge: jobCard.laborCharge || 0,
        partsTotal: jobCard.partsTotal || 0,
        totalAmount: jobCard.totalAmount || 0,
        assignedTech: jobCard.assignedTech || "",
        estimatedDelivery: jobCard.estimatedDelivery ? new Date(jobCard.estimatedDelivery).toISOString().slice(0, 10) : "",
        notes: jobCard.notes || "",
      })
    }
  }, [jobCard])

  if (!jobCard) return null

  const handleAdvance = async (newStatus: string) => {
    setSaving(true)
    try {
      const res = await api.patch<{ serviceRecordCreated?: boolean }>(`/api/v1/auto/jobcards/${jobCard.id}`, { status: newStatus })
      toast.success(`Job card moved to '${JOB_STATUS_LABELS[newStatus]}'.${res.serviceRecordCreated ? " Service history auto-created." : ""}`)
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.patch(`/api/v1/auto/jobcards/${jobCard.id}`, { ...form, status })
      toast.success("Job card updated!")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/auto/jobcards/${jobCard.id}`)
      toast.success("Job card deleted")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const currentIdx = JOB_STATUSES.indexOf(status as JobStatus)
  const total = (form.totalAmount > 0 ? form.totalAmount : form.laborCharge + form.partsTotal)

  return (
    <Dialog open={!!jobCard} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            <Wrench className="w-5 h-5" />
            <span className="font-mono">{jobCard.jobCardNumber}</span>
            <Badge className={cn(JOB_STATUS_COLORS[jobCard.status], "text-[10px]")}>{JOB_STATUS_LABELS[jobCard.status]}</Badge>
            <Badge className={cn(PRIORITY_COLORS[jobCard.priority] || "bg-gray-100 text-gray-700", "text-[10px]")}>{jobCard.priority}</Badge>
          </DialogTitle>
          <DialogDescription>
            {jobCard.vehicle && (
              <span>
                Vehicle: <span className="font-mono font-medium">{jobCard.vehicle.regNumber}</span> · {jobCard.vehicle.make} {jobCard.vehicle.model} · {jobCard.vehicle.ownerName} ({jobCard.vehicle.ownerPhone})
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Pipeline visualization */}
        <div className="flex items-center gap-1 mb-4">
          {JOB_STATUSES.map((st, i) => {
            const passed = i < currentIdx
            const active = i === currentIdx
            const Icon = st === "pending" ? Clock : st === "diagnosed" ? Search : st === "in-progress" ? Wrench : st === "completed" ? CheckCircle2 : Truck
            return (
              <div key={st} className="flex items-center gap-1 flex-1">
                <div className={cn(
                  "flex-1 flex flex-col items-center gap-1 py-2 px-1 rounded-lg border",
                  active ? cn(JOB_STATUS_COLORS[st], "border-current/30") :
                  passed ? "bg-green-100 text-green-700 border-green-200" :
                  "bg-secondary/40 text-muted-foreground border-border"
                )}>
                  <Icon className="w-4 h-4" />
                  <span className="text-[10px] font-medium">{JOB_STATUS_LABELS[st]}</span>
                </div>
                {i < JOB_STATUSES.length - 1 && <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />}
              </div>
            )
          })}
        </div>

        {/* Advance-status quick actions */}
        {currentIdx < JOB_STATUSES.length - 1 && (
          <div className="flex flex-wrap items-center gap-2 mb-3 p-3 rounded-lg bg-brand/5 border border-brand/20">
            <span className="text-sm font-medium">Advance to:</span>
            {JOB_STATUSES.slice(currentIdx + 1).map(st => (
              <Button key={st} size="sm" variant="outline" onClick={() => handleAdvance(st)} disabled={saving}>
                {JOB_STATUS_LABELS[st]}
              </Button>
            ))}
          </div>
        )}

        {/* Editable fields */}
        <div className="grid sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {JOB_STATUSES.map(st => <SelectItem key={st} value={st}>{JOB_STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Service Type</Label>
            <Select value={form.serviceType} onValueChange={(v) => setForm({ ...form, serviceType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="periodic">Periodic Service</SelectItem>
                <SelectItem value="repair">Repair</SelectItem>
                <SelectItem value="accident">Accident</SelectItem>
                <SelectItem value="warranty">Warranty</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="low">Low</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Assigned Technician</Label>
            <Input value={form.assignedTech} onChange={(e) => setForm({ ...form, assignedTech: e.target.value })} placeholder="Suresh Kumar" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Complaints</Label>
            <Textarea value={form.complaints} onChange={(e) => setForm({ ...form, complaints: e.target.value })} rows={2} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Diagnosis</Label>
            <Textarea value={form.diagnosis} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} rows={2} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Work Done / Parts Used</Label>
            <Textarea value={form.workDone} onChange={(e) => setForm({ ...form, workDone: e.target.value })} rows={2} />
          </div>
          <div className="space-y-1.5">
            <Label>Labour Charge (₹)</Label>
            <Input type="number" value={form.laborCharge} onChange={(e) => setForm({ ...form, laborCharge: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="space-y-1.5">
            <Label>Parts Total (₹)</Label>
            <Input type="number" value={form.partsTotal} onChange={(e) => setForm({ ...form, partsTotal: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="space-y-1.5">
            <Label>Total Amount (₹)</Label>
            <Input type="number" value={form.totalAmount} onChange={(e) => setForm({ ...form, totalAmount: parseFloat(e.target.value) || 0 })} />
          </div>
          <div className="space-y-1.5">
            <Label>Estimated Delivery</Label>
            <Input type="date" value={form.estimatedDelivery} onChange={(e) => setForm({ ...form, estimatedDelivery: e.target.value })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
          </div>
        </div>

        <div className="p-3 rounded-lg bg-brand/5 border border-brand/20">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-sm font-medium">Live Total</span>
            <span className="text-2xl font-bold">₹{Number(total).toLocaleString("en-IN")}</span>
          </div>
          <div className="text-xs text-muted-foreground mt-1">Labour ₹{Number(form.laborCharge).toLocaleString("en-IN")} + Parts ₹{Number(form.partsTotal).toLocaleString("en-IN")}</div>
        </div>

        <DialogFooter className="flex items-center justify-between gap-2">
          <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
            <Trash2 className="w-4 h-4 mr-2" /> {deleting ? "Deleting…" : "Delete"}
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Close</Button>
            <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {saving ? "Saving…" : "Save Changes"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Vehicle Detail Dialog ───────────────────────────────────────────────────
function VehicleDetailDialog({ vehicle, onClose, onSaved }: { vehicle: any | null; onClose: () => void; onSaved: () => void }) {
  const [tab, setTab] = useState<"detail" | "edit">("detail")
  const [deleting, setDeleting] = useState(false)

  useEffect(() => { if (vehicle) setTab("detail") }, [vehicle])

  if (!vehicle) return null

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/auto/vehicles/${vehicle.id}`)
      toast.success("Vehicle deleted")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Dialog open={!!vehicle} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            {vehicle.make === "Royal Enfield" || vehicle.make === "Bajaj" || vehicle.make === "KTM" || vehicle.make === "TVS" || vehicle.make === "Hero" ? <Bike className="w-5 h-5" /> : <Car className="w-5 h-5" />}
            <span>{vehicle.make} {vehicle.model}</span>
            {vehicle.variant && <span className="text-sm text-muted-foreground">{vehicle.variant}</span>}
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono font-medium text-foreground">{vehicle.regNumber}</span>
            {vehicle.year && ` · ${vehicle.year}`}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="detail"><FileText className="w-4 h-4 mr-1" /> Detail</TabsTrigger>
            <TabsTrigger value="edit"><Pencil className="w-4 h-4 mr-1" /> Edit</TabsTrigger>
          </TabsList>

          <TabsContent value="detail" className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-2">
              <InfoCard label="Owner" value={vehicle.ownerName} icon={User} />
              <InfoCard label="Phone" value={vehicle.ownerPhone} icon={Phone} />
              <InfoCard label="Fuel Type" value={vehicle.fuelType} icon={Fuel} />
              <InfoCard label="Transmission" value={vehicle.transmission || "—"} icon={SettingsIcon} />
              <InfoCard label="Odometer" value={`${Number(vehicle.odometer).toLocaleString("en-IN")} km`} icon={Gauge} />
              <InfoCard label="Year" value={vehicle.year ? String(vehicle.year) : "—"} icon={Calendar} />
              {vehicle.ownerEmail && <InfoCard label="Email" value={vehicle.ownerEmail} icon={User} />}
              {vehicle.nextServiceDue && <InfoCard label="Next Service" value={new Date(vehicle.nextServiceDue).toLocaleDateString("en-IN")} icon={Calendar} />}
            </div>
            {vehicle.notes && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                <div className="text-xs font-medium text-amber-900 mb-1 flex items-center gap-1"><FileText className="w-3 h-3" /> Notes</div>
                <div className="text-sm text-amber-800">{vehicle.notes}</div>
              </div>
            )}
            <DialogFooter className="flex items-center justify-between">
              <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
                <Trash2 className="w-4 h-4 mr-2" /> {deleting ? "Deleting…" : "Delete"}
              </Button>
              <Button variant="outline" onClick={() => setTab("edit")}>
                <Pencil className="w-4 h-4 mr-2" /> Edit Vehicle
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="edit" className="space-y-3">
            {/* Inline edit by reusing VehicleDialog with the vehicle prop */}
            <InlineVehicleEdit vehicle={vehicle} onSaved={() => { onSaved(); onClose() }} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

// Inline editor that reuses the VehicleDialog state machine but renders inline.
// We implement it as a thin wrapper so we don't open another Dialog inside this one.
function InlineVehicleEdit({ vehicle, onSaved }: { vehicle: any; onSaved: () => void }) {
  const [form, setForm] = useState({
    regNumber: vehicle.regNumber, make: vehicle.make, model: vehicle.model, variant: vehicle.variant || "",
    year: vehicle.year || new Date().getFullYear(), fuelType: vehicle.fuelType || "petrol",
    transmission: vehicle.transmission || "manual", ownerName: vehicle.ownerName, ownerPhone: vehicle.ownerPhone,
    ownerEmail: vehicle.ownerEmail || "", odometer: vehicle.odometer || 0,
    nextServiceDue: vehicle.nextServiceDue ? new Date(vehicle.nextServiceDue).toISOString().slice(0, 10) : "",
    notes: vehicle.notes || "",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.regNumber || !form.make || !form.model || !form.ownerName || !form.ownerPhone) {
      toast.error("Reg number, make, model, owner name & phone are required")
      return
    }
    setSaving(true)
    try {
      await api.patch(`/api/v1/auto/vehicles/${vehicle.id}`, form)
      toast.success("Vehicle updated!")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="grid sm:grid-cols-2 gap-3 py-1">
      <div className="space-y-1.5">
        <Label>Registration Number *</Label>
        <Input value={form.regNumber} onChange={(e) => setForm({ ...form, regNumber: e.target.value.toUpperCase() })} />
      </div>
      <div className="space-y-1.5">
        <Label>Year</Label>
        <Input type="number" value={form.year} onChange={(e) => setForm({ ...form, year: parseInt(e.target.value) || 0 })} />
      </div>
      <div className="space-y-1.5">
        <Label>Make *</Label>
        <Select value={form.make} onValueChange={(v) => setForm({ ...form, make: v, model: VEHICLE_MODELS_BY_MAKE[v]?.[0] || "" })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {MAKES.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label>Model *</Label>
        <Select value={form.model} onValueChange={(v) => setForm({ ...form, model: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {(VEHICLE_MODELS_BY_MAKE[form.make] || []).map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label>Variant</Label>
        <Input value={form.variant} onChange={(e) => setForm({ ...form, variant: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label>Fuel Type</Label>
        <Select value={form.fuelType} onValueChange={(v) => setForm({ ...form, fuelType: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="petrol">Petrol</SelectItem>
            <SelectItem value="diesel">Diesel</SelectItem>
            <SelectItem value="cng">CNG</SelectItem>
            <SelectItem value="electric">Electric</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label>Transmission</Label>
        <Select value={form.transmission} onValueChange={(v) => setForm({ ...form, transmission: v })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="manual">Manual</SelectItem>
            <SelectItem value="automatic">Automatic</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label>Odometer (km)</Label>
        <Input type="number" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: parseInt(e.target.value) || 0 })} />
      </div>
      <div className="space-y-1.5">
        <Label>Owner Name *</Label>
        <Input value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label>Owner Phone *</Label>
        <Input value={form.ownerPhone} onChange={(e) => setForm({ ...form, ownerPhone: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label>Owner Email</Label>
        <Input type="email" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} />
      </div>
      <div className="space-y-1.5">
        <Label>Next Service Due</Label>
        <Input type="date" value={form.nextServiceDue} onChange={(e) => setForm({ ...form, nextServiceDue: e.target.value })} />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label>Notes</Label>
        <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
      </div>
      <div className="sm:col-span-2 flex justify-end gap-2">
        <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
          {saving ? "Saving…" : "Save Changes"}
        </Button>
      </div>
    </div>
  )
}

// ─── Shared helpers ─────────────────────────────────────────────────────────
function InfoCard({ label, value, icon: Icon }: { label: string; value: string; icon: any }) {
  return (
    <div className="p-2 rounded-lg bg-secondary/50">
      <div className="text-[10px] text-muted-foreground flex items-center gap-1"><Icon className="w-3 h-3" /> {label}</div>
      <div className="text-sm font-medium mt-0.5 truncate">{value}</div>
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

// ─── Service Packages Sub-Tab ────────────────────────────────────────────────
function ServicePackagesSubTab() {
  const [packages, setPackages] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ name: "", category: "periodic", vehicleType: "four_wheeler", basePrice: 0, estimatedHours: 2, description: "" })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ packages: any[] }>("/api/v1/auto/packages")
      setPackages(data.packages || [])
    } catch { toast.error("Failed to load packages") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async () => {
    try {
      await api.post("/api/v1/auto/packages", form)
      toast.success("Package created")
      setShowCreate(false)
      setForm({ name: "", category: "periodic", vehicleType: "four_wheeler", basePrice: 0, estimatedHours: 2, description: "" })
      load()
    } catch { toast.error("Failed to create package") }
  }

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  return (
    <div>
      <div className="flex justify-between mb-4">
        <h3 className="text-base font-semibold">Service Packages</h3>
        <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowCreate(!showCreate)}>
          <Plus className="w-4 h-4 mr-1" /> Add Package
        </Button>
      </div>
      {showCreate && (
        <Card className="mb-4"><CardContent className="p-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Periodic Service (10K km)" /></div>
            <div><Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="periodic">Periodic</SelectItem><SelectItem value="brake">Brake</SelectItem>
                  <SelectItem value="ac">AC</SelectItem><SelectItem value="electrical">Electrical</SelectItem>
                  <SelectItem value="body">Body</SelectItem><SelectItem value="wash">Wash</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Vehicle Type</Label>
              <Select value={form.vehicleType} onValueChange={(v) => setForm({ ...form, vehicleType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="four_wheeler">Four Wheeler</SelectItem>
                  <SelectItem value="two_wheeler">Two Wheeler</SelectItem>
                  <SelectItem value="both">Both</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Base Price (₹)</Label><Input type="number" value={form.basePrice} onChange={(e) => setForm({ ...form, basePrice: parseFloat(e.target.value) || 0 })} /></div>
            <div><Label>Est. Hours</Label><Input type="number" value={form.estimatedHours} onChange={(e) => setForm({ ...form, estimatedHours: parseFloat(e.target.value) || 2 })} /></div>
          </div>
          <div><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} /></div>
          <Button onClick={create} className="bg-brand hover:bg-brand/90 text-brand-foreground">Create Package</Button>
        </CardContent></Card>
      )}
      {packages.length === 0 ? (
        <EmptyState icon={ClipboardList} title="No service packages" desc="Create service packages like 'Periodic Service 10K km', 'Brake Service', 'AC Service' etc." />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {packages.map((p) => (
            <Card key={p.id}><CardContent className="p-4">
              <div className="flex items-center justify-between mb-2">
                <Badge variant="secondary">{p.category}</Badge>
                <span className="text-lg font-bold">₹{Number(p.basePrice).toLocaleString("en-IN")}</span>
              </div>
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-muted-foreground mt-1">{p.vehicleType.replace("_", " ")} · {p.estimatedHours}h</div>
              {p.description && <div className="text-sm text-muted-foreground mt-2 line-clamp-2">{p.description}</div>}
            </CardContent></Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Bookings Sub-Tab ─────────────────────────────────────────────────────────
function BookingsSubTab() {
  const [bookings, setBookings] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ bookings: any[] }>("/api/v1/auto/bookings")
      setBookings(data.bookings || [])
    } catch { toast.error("Failed to load bookings") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const STATUS_COLORS: Record<string, string> = {
    booked: "bg-blue-100 text-blue-700", confirmed: "bg-cyan-100 text-cyan-700",
    in_bay: "bg-amber-100 text-amber-700", in_progress: "bg-orange-100 text-orange-700",
    completed: "bg-green-100 text-green-700", cancelled: "bg-red-100 text-red-700",
    no_show: "bg-gray-100 text-gray-700",
  }

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  return (
    <div>
      <h3 className="text-base font-semibold mb-4">Service Bookings</h3>
      {bookings.length === 0 ? (
        <EmptyState icon={Calendar} title="No bookings yet" desc="Bookings appear here when customers schedule a service." />
      ) : (
        <div className="space-y-2">
          {bookings.map((b) => (
            <Card key={b.id}><CardContent className="p-3 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{b.customerName}</span>
                  <Badge className={STATUS_COLORS[b.status] || "bg-gray-100"}>{b.status}</Badge>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {new Date(b.scheduledDate).toLocaleDateString()} · {b.scheduledSlot} · {b.serviceType}
                </div>
              </div>
              <div className="flex gap-1">
                {b.status === "booked" && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.post(`/api/v1/auto/bookings/${b.id}/confirm`); load() }}>Confirm</Button>
                )}
                {b.status === "confirmed" && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.post(`/api/v1/auto/bookings/${b.id}/start-service`); load() }}>Start</Button>
                )}
                {b.status === "in_bay" && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.post(`/api/v1/auto/bookings/${b.id}/complete`); load() }}>Complete</Button>
                )}
                {(b.status === "booked" || b.status === "confirmed") && (
                  <Button size="sm" variant="outline" className="text-red-600" onClick={async () => { await api.post(`/api/v1/auto/bookings/${b.id}/cancel`, { reason: "Cancelled" }); load() }}>Cancel</Button>
                )}
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Technicians Sub-Tab ──────────────────────────────────────────────────────
function TechniciansSubTab() {
  const [techs, setTechs] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ name: "", phone: "", specialization: "general" })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ technicians: any[] }>("/api/v1/auto/technicians")
      setTechs(data.technicians || [])
    } catch { toast.error("Failed to load technicians") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async () => {
    try { await api.post("/api/v1/auto/technicians", form); toast.success("Technician added"); setShowCreate(false); setForm({ name: "", phone: "", specialization: "general" }); load() }
    catch { toast.error("Failed to add technician") }
  }

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  return (
    <div>
      <div className="flex justify-between mb-4">
        <h3 className="text-base font-semibold">Technicians</h3>
        <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowCreate(!showCreate)}>
          <Plus className="w-4 h-4 mr-1" /> Add Technician
        </Button>
      </div>
      {showCreate && (
        <Card className="mb-4"><CardContent className="p-4 space-y-3">
          <div className="grid sm:grid-cols-3 gap-3">
            <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div><Label>Specialization</Label>
              <Select value={form.specialization} onValueChange={(v) => setForm({ ...form, specialization: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="general">General</SelectItem><SelectItem value="engine">Engine</SelectItem>
                  <SelectItem value="transmission">Transmission</SelectItem><SelectItem value="electrical">Electrical</SelectItem>
                  <SelectItem value="body">Body</SelectItem><SelectItem value="ac">AC</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button onClick={create} className="bg-brand hover:bg-brand/90 text-brand-foreground">Add</Button>
        </CardContent></Card>
      )}
      {techs.length === 0 ? (
        <EmptyState icon={User} title="No technicians" desc="Add technicians to assign job cards and track workload." />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {techs.map((t) => (
            <Card key={t.id}><CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium">{t.name}</div>
                  <div className="text-xs text-muted-foreground">{t.specialization} · {t.phone || "No phone"}</div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold">{t.totalJobs} jobs</div>
                  <div className="text-xs text-muted-foreground">⭐ {t.rating.toFixed(1)}</div>
                </div>
              </div>
              {t.currentBay && <Badge className="mt-2 bg-amber-100 text-amber-700">Bay {t.currentBay}</Badge>}
            </CardContent></Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Spare Parts Sub-Tab ──────────────────────────────────────────────────────
function SparePartsSubTab() {
  const [parts, setParts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ name: "", category: "general", brand: "", unitPrice: 0, stockQuantity: 0, reorderLevel: 5, partNumber: "" })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ parts: any[] }>("/api/v1/auto/spare-parts")
      setParts(data.parts || [])
    } catch { toast.error("Failed to load parts") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async () => {
    try { await api.post("/api/v1/auto/spare-parts", form); toast.success("Part added"); setShowCreate(false); setForm({ name: "", category: "general", brand: "", unitPrice: 0, stockQuantity: 0, reorderLevel: 5, partNumber: "" }); load() }
    catch { toast.error("Failed to add part") }
  }

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  return (
    <div>
      <div className="flex justify-between mb-4">
        <h3 className="text-base font-semibold">Spare Parts Inventory</h3>
        <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowCreate(!showCreate)}>
          <Plus className="w-4 h-4 mr-1" /> Add Part
        </Button>
      </div>
      {showCreate && (
        <Card className="mb-4"><CardContent className="p-4 space-y-3">
          <div className="grid sm:grid-cols-3 gap-3">
            <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Oil Filter — Maruti Swift" /></div>
            <div><Label>Part Number</Label><Input value={form.partNumber} onChange={(e) => setForm({ ...form, partNumber: e.target.value })} /></div>
            <div><Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="oil">Oil</SelectItem><SelectItem value="filter">Filter</SelectItem>
                  <SelectItem value="brake">Brake</SelectItem><SelectItem value="electrical">Electrical</SelectItem>
                  <SelectItem value="body">Body</SelectItem><SelectItem value="tyre">Tyre</SelectItem>
                  <SelectItem value="battery">Battery</SelectItem><SelectItem value="coolant">Coolant</SelectItem>
                  <SelectItem value="general">General</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div><Label>Brand</Label><Input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} /></div>
            <div><Label>Unit Price (₹)</Label><Input type="number" value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: parseFloat(e.target.value) || 0 })} /></div>
            <div><Label>Stock Qty</Label><Input type="number" value={form.stockQuantity} onChange={(e) => setForm({ ...form, stockQuantity: parseInt(e.target.value) || 0 })} /></div>
            <div><Label>Reorder Level</Label><Input type="number" value={form.reorderLevel} onChange={(e) => setForm({ ...form, reorderLevel: parseInt(e.target.value) || 5 })} /></div>
          </div>
          <Button onClick={create} className="bg-brand hover:bg-brand/90 text-brand-foreground">Add Part</Button>
        </CardContent></Card>
      )}
      {parts.length === 0 ? (
        <EmptyState icon={SettingsIcon} title="No spare parts" desc="Add spare parts to track inventory and deduct from stock when used in job cards." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left">
              <th className="py-2">Name</th><th>Category</th><th>Brand</th>
              <th>Price</th><th>Stock</th><th>Status</th>
            </tr></thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.id} className="border-b">
                  <td className="py-2 font-medium">{p.name}</td>
                  <td><Badge variant="secondary">{p.category}</Badge></td>
                  <td>{p.brand || "—"}</td>
                  <td>₹{Number(p.unitPrice).toLocaleString("en-IN")}</td>
                  <td>{p.stockQuantity}</td>
                  <td>{p.stockQuantity <= p.reorderLevel ? <Badge className="bg-red-100 text-red-700">Low</Badge> : <Badge className="bg-green-100 text-green-700">OK</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ─── Estimates Sub-Tab ─────────────────────────────────────────────────────────
function EstimatesSubTab() {
  const [estimates, setEstimates] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ estimates: any[] }>("/api/v1/auto/estimates")
      setEstimates(data.estimates || [])
    } catch { toast.error("Failed to load estimates") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  return (
    <div>
      <h3 className="text-base font-semibold mb-4">Service Estimates</h3>
      {estimates.length === 0 ? (
        <EmptyState icon={FileText} title="No estimates" desc="Create estimates for customers before starting service. Approved estimates can be converted to job cards." />
      ) : (
        <div className="space-y-2">
          {estimates.map((e) => (
            <Card key={e.id}><CardContent className="p-3 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium">{e.estimateNumber}</span>
                  <Badge variant="secondary">{e.status}</Badge>
                </div>
                <div className="text-xs text-muted-foreground mt-1">
                  {e.customerName} · {e.customerPhone} · ₹{Number(e.grandTotal).toLocaleString("en-IN")}
                </div>
              </div>
              <div className="flex gap-1">
                {e.status === "draft" && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.post(`/api/v1/auto/estimates/${e.id}/approve`); load() }}>Approve</Button>
                )}
                {e.status === "approved" && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.post(`/api/v1/auto/estimates/${e.id}/convert`); toast.success("Converted to job card"); load() }}>→ Job Card</Button>
                )}
                {e.status !== "rejected" && e.status !== "converted" && (
                  <Button size="sm" variant="outline" className="text-red-600" onClick={async () => { await api.post(`/api/v1/auto/estimates/${e.id}/reject`, { reason: "" }); load() }}>Reject</Button>
                )}
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Reminders Sub-Tab ─────────────────────────────────────────────────────────
function RemindersSubTab() {
  const [reminders, setReminders] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ reminders: any[] }>("/api/v1/auto/reminders")
      setReminders(data.reminders || [])
    } catch { toast.error("Failed to load reminders") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  return (
    <div>
      <div className="flex justify-between mb-4">
        <h3 className="text-base font-semibold">Service Reminders</h3>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={async () => { await api.post("/api/v1/auto/reminders/generate"); toast.success("Reminders generated"); load() }}>
            <BellRing className="w-4 h-4 mr-1" /> Generate
          </Button>
          <Button size="sm" variant="outline" onClick={async () => { await api.post("/api/v1/auto/reminders/send-pending"); toast.success("Pending reminders sent"); load() }}>
            Send All
          </Button>
        </div>
      </div>
      {reminders.length === 0 ? (
        <EmptyState icon={BellRing} title="No reminders" desc="Click 'Generate' to scan vehicles for due services, insurance, PUC, and warranty expiry." />
      ) : (
        <div className="space-y-2">
          {reminders.map((r) => (
            <Card key={r.id}><CardContent className="p-3 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">{r.reminderType.replace("_", " ")}</Badge>
                  <Badge className={r.status === "sent" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}>{r.status}</Badge>
                </div>
                <div className="text-xs text-muted-foreground mt-1">{r.message}</div>
                <div className="text-xs text-muted-foreground">Due: {new Date(r.dueDate).toLocaleDateString()}</div>
              </div>
              {r.status === "pending" && (
                <Button size="sm" variant="outline" onClick={async () => { await api.post(`/api/v1/auto/reminders/${r.id}/send`); load() }}>Send</Button>
              )}
            </CardContent></Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Reports Sub-Tab ───────────────────────────────────────────────────────────
function ReportsSubTab() {
  const [stats, setStats] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ stats: any }>("/api/v1/auto/reports/dashboard")
      setStats(data.stats || data)
    } catch { toast.error("Failed to load reports") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  if (loading) return <div className="py-8 text-center text-muted-foreground">Loading…</div>
  if (!stats) return <EmptyState icon={BarChart3} title="No data" desc="Complete some job cards to see reports." />
  return (
    <div>
      <h3 className="text-base font-semibold mb-4">Dashboard Reports</h3>
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Wrench} label="Today's Jobs" value={stats.todayJobs ?? 0} color="text-blue-600" />
        <StatCard icon={Clock} label="Pending Jobs" value={stats.pendingJobs ?? 0} color="text-amber-600" />
        <StatCard icon={IndianRupee} label="Today's Revenue" value={`₹${Number(stats.todayRevenue ?? 0).toLocaleString("en-IN")}`} color="text-green-600" />
        <StatCard icon={Calendar} label="Due This Week" value={stats.dueThisWeek ?? 0} color="text-orange-600" />
      </div>
      {stats.lowStockCount > 0 && (
        <Card className="mt-4 border-red-200"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-red-700">
            <AlertCircle className="w-4 h-4" />
            <span className="text-sm font-medium">{stats.lowStockCount} spare part(s) are low on stock</span>
          </div>
        </CardContent></Card>
      )}
    </div>
  )
}
