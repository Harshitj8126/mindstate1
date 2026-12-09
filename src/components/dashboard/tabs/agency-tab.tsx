"use client"

import { useEffect, useMemo, useState } from "react"
import {
  Briefcase, Users, TrendingUp, IndianRupee, Plus, Trash2, Pencil, Phone,
  Sparkles, Search, Mail, ChevronRight, Calendar, Crown,
  Building2, Activity, AlertTriangle, CheckCircle2, XCircle, DollarSign,
  Percent, UserPlus, UserMinus, Clock, Zap, User,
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
import { Progress } from "@/components/ui/progress"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Domain constants ──────────────────────────────────────────────────────
const CLIENT_TYPES = [
  "restaurant", "medical_store", "retail", "salon", "electronics",
  "auto_service", "travel", "real_estate", "agency",
] as const

const TYPE_LABELS: Record<string, string> = {
  restaurant: "Restaurant",
  medical_store: "Medical Store",
  retail: "Kirana / Retail",
  salon: "Salon / Beauty",
  electronics: "Electronics",
  auto_service: "Auto Service",
  travel: "Travel Agency",
  
  real_estate: "Real Estate",
  agency: "Sub-Agency",
}

const TYPE_COLORS: Record<string, string> = {
  restaurant: "bg-orange-100 text-orange-700",
  medical_store: "bg-emerald-100 text-emerald-700",
  retail: "bg-amber-100 text-amber-700",
  salon: "bg-pink-100 text-pink-700",
  electronics: "bg-purple-100 text-purple-700",
  auto_service: "bg-blue-100 text-blue-700",
  travel: "bg-cyan-100 text-cyan-700",
  
  real_estate: "bg-teal-100 text-teal-700",
  agency: "bg-fuchsia-100 text-fuchsia-700",
}

const STATUSES = ["active", "trial", "churned", "suspended"] as const
type Status = (typeof STATUSES)[number]

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  trial: "Trial",
  churned: "Churned",
  suspended: "Suspended",
}

const STATUS_COLORS: Record<string, string> = {
  active: "bg-green-100 text-green-700 border-green-200",
  trial: "bg-blue-100 text-blue-700 border-blue-200",
  churned: "bg-red-100 text-red-700 border-red-200",
  suspended: "bg-amber-100 text-amber-700 border-amber-200",
}

const STATUS_ICONS: Record<string, any> = {
  active: CheckCircle2,
  trial: Clock,
  churned: XCircle,
  suspended: AlertTriangle,
}

const PLAN_LABELS: Record<string, string> = {
  starter: "Starter",
  growth: "Growth",
  professional: "Professional",
  business: "Business",
}

// ─── Demo seed data ────────────────────────────────────────────────────────
const DEMO_CLIENTS = [
  { clientName: "Shree Krishna Veg Restaurant", clientType: "restaurant", contactName: "Prakash Shetty", contactEmail: "prakash@shreekrishna.in", contactPhone: "+91 98200 11223", planTier: "growth", monthlyFee: 2499, costPrice: 1499, status: "active", notes: "Onboarded Aug 1. WhatsApp widget live on website. 14-day trial converted." },
  { clientName: "City Care Pharmacy", clientType: "medical_store", contactName: "Dr. Anjali Rao", contactEmail: "anjali@citycarepharma.in", contactPhone: "+91 99300 55667", planTier: "professional", monthlyFee: 3999, costPrice: 2199, status: "active", notes: "Prescription refill automation. 2 location multi-store." },
  { clientName: "Glow & Grace Salon", clientType: "salon", contactName: "Meera Krishnan", contactEmail: "meera@glowgrace.in", contactPhone: "+91 98765 43210", planTier: "growth", monthlyFee: 2499, costPrice: 1499, status: "active", notes: "Booking AI on Instagram + WhatsApp. Trial-to-active conversion 9 days." },
  { clientName: "Patil Electronics Hub", clientType: "electronics", contactName: "Suresh Patil", contactEmail: "suresh@patilelectronics.in", contactPhone: "+91 98112 33456", planTier: "business", monthlyFee: 5999, costPrice: 2999, status: "active", notes: "Service ticket triage AI. Bulk reseller — 4 brands under one roof." },
  { clientName: "Bharat Auto Garage", clientType: "auto_service", contactName: "Vikram Singh", contactEmail: "vikram@bharatauto.in", contactPhone: "+91 90040 67890", planTier: "growth", monthlyFee: 2499, costPrice: 1499, status: "trial", notes: "14-day trial. Job-card auto-fill via WhatsApp. Convincing to upgrade to professional." },
  { clientName: "Wanderlust Travels", clientType: "travel", contactName: "Pooja Bhat", contactEmail: "pooja@wanderlust.co.in", contactPhone: "+91 99001 22334", planTier: "professional", monthlyFee: 3999, costPrice: 2199, status: "active", notes: "Itinerary generation AI + booking capture. High ARPU client." },
  { clientName: "Bright Future Digital Agency", clientType: "agency", contactName: "Ramesh Deshpande", contactEmail: "ramesh@brightfuture.com", contactPhone: "+91 98180 55667", planTier: "business", monthlyFee: 5999, costPrice: 2999, status: "active", notes: "Marketing automation. 15 clients managed." },
  { clientName: "Maratha Properties", clientType: "real_estate", contactName: "Sanjay Kulkarni", contactEmail: "sanjay@marathaprops.in", contactPhone: "+91 99600 12345", planTier: "professional", monthlyFee: 3999, costPrice: 2199, status: "churned", notes: "Churned Oct 14 — switched to in-house WhatsApp. Winback campaign scheduled." },
  { clientName: "Swagat Kirana Store", clientType: "retail", contactName: "Anil Joshi", contactEmail: "anil@swagatstores.in", contactPhone: "+91 99890 67890", planTier: "starter", monthlyFee: 999, costPrice: 599, status: "trial", notes: "Single-store kirana. Loyalty points + WhatsApp catalog. 14d trial Day 3." },
  { clientName: "Royal Spice Multi-Cuisine", clientType: "restaurant", contactName: "Imran Khan", contactEmail: "imran@royalspice.in", contactPhone: "+91 99700 88990", planTier: "growth", monthlyFee: 2499, costPrice: 1499, status: "suspended", notes: "Suspended — invoice overdue 45 days. Reached out 2x. Awaiting payment." },
  { clientName: "HealWell Clinic Chain", clientType: "medical_store", contactName: "Dr. Sunita Menon", contactEmail: "sunita@healwell.in", contactPhone: "+91 98230 44556", planTier: "business", monthlyFee: 5999, costPrice: 2999, status: "active", notes: "3-clinic chain. Top-margin client. White-labelled bot for each branch." },
  { clientName: "TechMate Phone Repair", clientType: "electronics", contactName: "Karan Mehta", contactEmail: "karan@techmate.in", contactPhone: "+91 90090 11122", planTier: "starter", monthlyFee: 999, costPrice: 599, status: "active", notes: "Repair-status bot. Solo owner-operator. Likely to upsell to growth within 60d." },
]

// ─── Main AgencyTab component ──────────────────────────────────────────────
export function AgencyTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [clients, setClients] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [seedLoading, setSeedLoading] = useState(false)

  const [clientDialogOpen, setClientDialogOpen] = useState(false)
  const [editingClient, setEditingClient] = useState<any | null>(null)
  const [selectedClient, setSelectedClient] = useState<any | null>(null)

  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [typeFilter, setTypeFilter] = useState<string>("all")

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/agency/dashboard").then(setDashboard).catch(() => {})
    api.get<{ clients: any[] }>("/api/v1/agency/clients").then((c) => setClients(c.clients)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  const handleLoadDemo = async () => {
    setSeedLoading(true)
    let added = 0
    try {
      for (const c of DEMO_CLIENTS) {
        try {
          await api.post("/api/v1/agency/clients", {
            ...c,
            // Backdate start dates by random 1-180 days for realistic tenure
            startDate: new Date(Date.now() - Math.floor(Math.random() * 180) * 86400000).toISOString(),
          })
          added++
        } catch (err: any) {
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
            return
          }
        }
      }
      toast.success(`Loaded ${added} demo reseller clients.`)
      loadAll()
      onRefresh()
    } finally {
      setSeedLoading(false)
    }
  }

  const filteredClients = useMemo(() => {
    return clients.filter(c => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false
      if (typeFilter !== "all" && c.clientType !== typeFilter) return false
      if (!search) return true
      const q = search.toLowerCase()
      return c.clientName?.toLowerCase().includes(q) ||
        c.contactName?.toLowerCase().includes(q) ||
        c.contactEmail?.toLowerCase().includes(q) ||
        c.contactPhone?.toLowerCase().includes(q)
    })
  }, [clients, search, statusFilter, typeFilter])

  const handleDeleteClient = async (c: any) => {
    if (!confirm(`Delete client "${c.clientName}"? This removes their record from your book of business.`)) return
    try {
      await api.delete(`/api/v1/agency/clients/${c.id}`)
      toast.success("Client deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading Agency module…</div>
  }

  const s = dashboard?.summary || {}
  const byStatus = dashboard?.byStatus || {}
  const statusTotal = Object.values(byStatus).reduce((a: number, b: any) => a + (b || 0), 0) || 1
  const byType = dashboard?.byType || {}

  return (
    <div className="space-y-6">
      {/* Header with demo loader */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Agency / Reseller Book of Business</div>
              <div className="text-sm text-muted-foreground">Track every client you've resold MindStack AI to — by type, plan, MRR, margin and churn. Provision chatbots & winback churned accounts.</div>
            </div>
          </div>
          <Button onClick={handleLoadDemo} disabled={seedLoading} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {seedLoading ? "Seeding…" : <><Sparkles className="w-4 h-4 mr-2" /> Load demo data</>}
          </Button>
        </CardContent>
      </Card>

      {/* Summary stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Clients" value={s.totalClients || 0} icon={Users} accent />
        <StatCard label="Active Clients" value={s.activeClients || 0} icon={Briefcase} />
        <StatCard label="Monthly Revenue" value={`₹${Number(s.monthlyRevenue || 0).toLocaleString("en-IN")}`} icon={TrendingUp} />
        <StatCard label="Monthly Margin" value={`₹${Number(s.monthlyMargin || 0).toLocaleString("en-IN")}`} icon={IndianRupee} />
      </div>

      {/* Detail cards: Margin %, Avg MRR, Churn */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Percent className="w-4 h-4" /> Margin %</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{(s.marginPct || 0).toFixed(1)}%</div>
            <div className="text-xs text-muted-foreground mt-1">Cost ₹{Number(s.monthlyCost || 0).toLocaleString("en-IN")} · Revenue ₹{Number(s.monthlyRevenue || 0).toLocaleString("en-IN")}</div>
            <Progress value={s.marginPct || 0} className="h-1.5 mt-2" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><DollarSign className="w-4 h-4" /> Avg MRR / Client</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Math.round(s.avgMonthlyFee || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">Across {s.activeClients || 0 + s.trialClients || 0} active+trial clients</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Activity className="w-4 h-4" /> 30-day Movement</CardTitle></CardHeader>
          <CardContent>
            <div className="flex items-center gap-4">
              <div>
                <div className="text-2xl font-bold flex items-center gap-1 text-green-600"><UserPlus className="w-4 h-4" />{s.newClients30 || 0}</div>
                <div className="text-[10px] text-muted-foreground">new signups</div>
              </div>
              <div>
                <div className="text-2xl font-bold flex items-center gap-1 text-red-500"><UserMinus className="w-4 h-4" />{s.churned30 || 0}</div>
                <div className="text-[10px] text-muted-foreground">churned</div>
              </div>
            </div>
            <div className="text-xs text-muted-foreground mt-2">ARR run-rate: ₹{Math.round(s.annualRevenue || 0).toLocaleString("en-IN")}</div>
          </CardContent>
        </Card>
      </div>

      {/* Status pipeline */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Activity className="w-4 h-4" /> Client Status Pipeline</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-stretch gap-2">
            {STATUSES.map((st, i) => {
              const Icon = STATUS_ICONS[st]
              const count = byStatus[st] || 0
              const pct = Math.round((count / (statusTotal as number)) * 100)
              return (
                <div key={st} className="flex items-center gap-2 flex-1 min-w-[150px]">
                  <div className={cn("flex-1 rounded-xl border p-3", STATUS_COLORS[st])}>
                    <div className="flex items-center justify-between mb-1">
                      <Icon className="w-4 h-4" />
                      <span className="text-2xl font-bold">{count}</span>
                    </div>
                    <div className="text-[10px] uppercase tracking-wide font-medium">{STATUS_LABELS[st]}</div>
                    <div className="text-[10px] opacity-70">{pct}% of book</div>
                    <Progress value={pct} className="h-1.5 mt-1.5" />
                  </div>
                  {i < STATUSES.length - 1 && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      {/* By client type breakdown */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Building2 className="w-4 h-4" /> Clients by Business Type</CardTitle>
        </CardHeader>
        <CardContent>
          {Object.keys(byType).length === 0 ? (
            <div className="text-sm text-muted-foreground">No clients yet.</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {Object.entries(byType).map(([type, count]) => (
                <div key={type} className={cn("rounded-lg px-3 py-2 border", TYPE_COLORS[type] || "bg-gray-100 text-gray-700 border-gray-200")}>
                  <div className="text-xs font-medium">{TYPE_LABELS[type] || type}</div>
                  <div className="text-lg font-bold">{count as number}</div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs defaultValue="clients">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="clients"><Briefcase className="w-4 h-4 mr-2" /> Clients ({clients.length})</TabsTrigger>
          <TabsTrigger value="top"><Crown className="w-4 h-4 mr-2" /> Top MRR</TabsTrigger>
          <TabsTrigger value="recent"><Zap className="w-4 h-4 mr-2" /> Recent Signups</TabsTrigger>
        </TabsList>

        {/* Clients tab */}
        <TabsContent value="clients" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search client / contact…" className="pl-8 w-72" />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-40"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {STATUSES.map(st => <SelectItem key={st} value={st}>{STATUS_LABELS[st]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-44"><SelectValue placeholder="All types" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  {CLIENT_TYPES.map(t => <SelectItem key={t} value={t}>{TYPE_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <ClientDialog
              open={clientDialogOpen}
              onOpenChange={(o) => { setClientDialogOpen(o); if (!o) setEditingClient(null) }}
              editing={editingClient}
              onSaved={() => { loadAll(); setClientDialogOpen(false); setEditingClient(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingClient(null); setClientDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Client
                </Button>
              }
            />
          </div>
          {filteredClients.length === 0 ? (
            <EmptyState icon={Briefcase} title="No clients in your book yet" desc="Add your reseller clients — restaurant owners, pharmacists, salon owners, etc. — or click 'Load demo data' for 12 sample clients across 7 business types." />
          ) : (
            <div className="space-y-2 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {filteredClients.map(c => {
                const StIcon = STATUS_ICONS[c.status] || CheckCircle2
                const marginPct = c.monthlyFee > 0 ? (c.margin / c.monthlyFee) * 100 : 0
                return (
                  <Card key={c.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand shrink-0">
                            <Briefcase className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm">{c.clientName}</span>
                              <Badge className={cn(STATUS_COLORS[c.status], "text-[10px]")}><StIcon className="w-2.5 h-2.5 mr-0.5" />{STATUS_LABELS[c.status] || c.status}</Badge>
                              <Badge className={cn(TYPE_COLORS[c.clientType] || "bg-gray-100 text-gray-700", "text-[10px]")}>{TYPE_LABELS[c.clientType] || c.clientType}</Badge>
                              <Badge variant="outline" className="text-[10px]">{PLAN_LABELS[c.planTier] || c.planTier}</Badge>
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                              <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{c.contactPhone}</span>
                              <span className="flex items-center gap-1"><Mail className="w-3 h-3" />{c.contactEmail}</span>
                              <span className="flex items-center gap-1"><User className="w-3 h-3" />{c.contactName}</span>
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                              <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" />{Number(c.monthlyFee).toLocaleString("en-IN")}/mo</span>
                              <span className="flex items-center gap-1 text-green-600"><TrendingUp className="w-3 h-3" />₹{Number(c.margin).toLocaleString("en-IN")} margin ({marginPct.toFixed(0)}%)</span>
                              <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />Since {new Date(c.startDate).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}</span>
                              {c.endDate && <span className="flex items-center gap-1 text-red-500"><XCircle className="w-3 h-3" />Ended {new Date(c.endDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}
                            </div>
                            {c.notes && <div className="text-xs text-muted-foreground mt-1 line-clamp-1 italic">"{c.notes}"</div>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button size="sm" variant="ghost" className="h-7" onClick={() => setSelectedClient(c)}>
                            <ChevronRight className="w-3 h-3 mr-1" /> Manage
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingClient(c); setClientDialogOpen(true) }}>
                            <Pencil className="w-3 h-3" />
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteClient(c)}>
                            <Trash2 className="w-3 h-3" />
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

        {/* Top MRR tab */}
        <TabsContent value="top" className="space-y-4">
          {dashboard?.topClients?.length === 0 ? (
            <EmptyState icon={Crown} title="No active clients yet" desc="Add clients to see your top MRR contributors here." />
          ) : (
            <div className="space-y-2">
              {(dashboard?.topClients || []).map((c: any, i: number) => (
                <Card key={c.id} className={cn(i === 0 && "border-amber-200 bg-amber-50/30")}>
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className={cn("flex items-center justify-center w-10 h-10 rounded-full font-bold text-sm shrink-0",
                      i === 0 ? "bg-amber-200 text-amber-900" : i === 1 ? "bg-gray-200 text-gray-700" : i === 2 ? "bg-yellow-200 text-yellow-900" : "bg-muted text-muted-foreground")}>
                      #{i + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{c.clientName}</span>
                        <Badge className={cn(TYPE_COLORS[c.clientType] || "bg-gray-100 text-gray-700", "text-[10px]")}>{TYPE_LABELS[c.clientType] || c.clientType}</Badge>
                        <Badge variant="outline" className="text-[10px]">{PLAN_LABELS[c.planTier] || c.planTier}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{c.contactPhone}</span>
                        <span className="flex items-center gap-1 text-green-600"><TrendingUp className="w-3 h-3" />₹{Number(c.margin).toLocaleString("en-IN")} margin</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-bold">₹{Number(c.monthlyFee).toLocaleString("en-IN")}</div>
                      <div className="text-[10px] text-muted-foreground">/month</div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Recent signups tab */}
        <TabsContent value="recent" className="space-y-4">
          {dashboard?.recentClients?.length === 0 ? (
            <EmptyState icon={Zap} title="No recent signups" desc="Clients added in the last 30 days will show here." />
          ) : (
            <div className="space-y-2">
              {(dashboard?.recentClients || []).map((c: any, i: number) => {
                const Icon = STATUS_ICONS[c.status] || CheckCircle2
                return (
                  <Card key={c.id}>
                    <CardContent className="p-4 flex items-center gap-3">
                      <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-sm">{c.clientName}</span>
                          <Badge className={cn(TYPE_COLORS[c.clientType] || "bg-gray-100 text-gray-700", "text-[10px]")}>{TYPE_LABELS[c.clientType] || c.clientType}</Badge>
                          <Badge className={cn(STATUS_COLORS[c.status], "text-[10px]")}>{STATUS_LABELS[c.status]}</Badge>
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                          <span className="flex items-center gap-1"><User className="w-3 h-3" />{c.contactName}</span>
                          <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{new Date(c.startDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-lg font-bold">₹{Number(c.monthlyFee).toLocaleString("en-IN")}</div>
                        <div className="text-[10px] text-muted-foreground">{PLAN_LABELS[c.planTier] || c.planTier}</div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Client detail dialog (status / churn actions) */}
      <ClientDetailDialog
        client={selectedClient}
        onClose={() => setSelectedClient(null)}
        onSaved={loadAll}
      />
    </div>
  )
}

// ─── Client Add/Edit Dialog ─────────────────────────────────────────────────
function ClientDialog({
  open, onOpenChange, editing, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const [form, setForm] = useState({
    clientName: "", clientType: "restaurant" as string,
    contactName: "", contactEmail: "", contactPhone: "",
    planTier: "growth", monthlyFee: 0, costPrice: 0,
    status: "active", startDate: "",
    notes: "",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        clientName: editing.clientName || "",
        clientType: editing.clientType || "restaurant",
        contactName: editing.contactName || "",
        contactEmail: editing.contactEmail || "",
        contactPhone: editing.contactPhone || "",
        planTier: editing.planTier || "growth",
        monthlyFee: editing.monthlyFee || 0,
        costPrice: editing.costPrice || 0,
        status: editing.status || "active",
        startDate: editing.startDate ? new Date(editing.startDate).toISOString().split("T")[0] : "",
        notes: editing.notes || "",
      })
    } else {
      setForm({
        clientName: "", clientType: "restaurant", contactName: "", contactEmail: "",
        contactPhone: "", planTier: "growth", monthlyFee: 0, costPrice: 0,
        status: "active", startDate: new Date().toISOString().split("T")[0],
        notes: "",
      })
    }
  }, [editing, open])

  const computedMargin = (Number(form.monthlyFee) || 0) - (Number(form.costPrice) || 0)
  const marginPct = Number(form.monthlyFee) > 0 ? (computedMargin / Number(form.monthlyFee)) * 100 : 0

  const handleSave = async () => {
    if (!form.clientName || !form.contactName || !form.contactEmail || !form.contactPhone) {
      toast.error("Client name, contact name, email and phone are all required")
      return
    }
    setSaving(true)
    try {
      const payload: any = {
        clientName: form.clientName,
        clientType: form.clientType,
        contactName: form.contactName,
        contactEmail: form.contactEmail,
        contactPhone: form.contactPhone,
        planTier: form.planTier,
        monthlyFee: Number(form.monthlyFee) || 0,
        costPrice: Number(form.costPrice) || 0,
        status: form.status,
        notes: form.notes || null,
      }
      if (form.startDate) payload.startDate = new Date(form.startDate).toISOString()
      if (editing) {
        await api.patch(`/api/v1/agency/clients/${editing.id}`, payload)
        toast.success("Client updated!")
      } else {
        await api.post("/api/v1/agency/clients", payload)
        toast.success("Client added!")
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
          <DialogTitle className="flex items-center gap-2"><Briefcase className="w-4 h-4" /> {editing ? "Edit Client" : "Add Reseller Client"}</DialogTitle>
          <DialogDescription>Margin auto-computed as monthlyFee − costPrice. One contact email = one client.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Client Business Name *</Label>
            <Input value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} placeholder="Shree Krishna Veg Restaurant" />
          </div>
          <div className="space-y-1.5">
            <Label>Client Type *</Label>
            <Select value={form.clientType} onValueChange={(v) => setForm({ ...form, clientType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CLIENT_TYPES.map(t => <SelectItem key={t} value={t}>{TYPE_LABELS[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Plan Tier</Label>
            <Select value={form.planTier} onValueChange={(v) => setForm({ ...form, planTier: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="starter">Starter</SelectItem>
                <SelectItem value="growth">Growth</SelectItem>
                <SelectItem value="professional">Professional</SelectItem>
                <SelectItem value="business">Business</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Contact Person *</Label>
            <Input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} placeholder="Prakash Shetty" />
          </div>
          <div className="space-y-1.5">
            <Label>Contact Phone *</Label>
            <Input value={form.contactPhone} onChange={(e) => setForm({ ...form, contactPhone: e.target.value })} placeholder="+91 98200 11223" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Contact Email *</Label>
            <Input type="email" value={form.contactEmail} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} placeholder="prakash@shreekrishna.in" />
          </div>
          <div className="space-y-1.5">
            <Label>Monthly Fee (₹) *</Label>
            <Input type="number" value={form.monthlyFee} onChange={(e) => setForm({ ...form, monthlyFee: parseFloat(e.target.value) || 0 })} placeholder="2499" />
          </div>
          <div className="space-y-1.5">
            <Label>Cost Price (₹)</Label>
            <Input type="number" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: parseFloat(e.target.value) || 0 })} placeholder="1499 (what you pay MindStack)" />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUSES.map(st => <SelectItem key={st} value={st}>{STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Start Date</Label>
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Onboarding status, winback notes, etc." />
          </div>
          <div className="sm:col-span-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between">
            <div className="text-xs text-emerald-700">Computed margin</div>
            <div className="text-lg font-bold text-emerald-900">₹{computedMargin.toLocaleString("en-IN")} ({marginPct.toFixed(1)}%)</div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Add Client"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Client Detail Dialog (status quick-actions) ───────────────────────────
function ClientDetailDialog({
  client, onClose, onSaved,
}: {
  client: any | null
  onClose: () => void
  onSaved: () => void
}) {
  const [status, setStatus] = useState<string>("active")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (client) setStatus(client.status || "active")
  }, [client])

  const handleUpdateStatus = async (newStatus: string) => {
    setSaving(true)
    try {
      await api.patch(`/api/v1/agency/clients/${client.id}`, { status: newStatus })
      toast.success(`Status set to ${STATUS_LABELS[newStatus]}`)
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (!client) return null
  const StIcon = STATUS_ICONS[client.status] || CheckCircle2
  const marginPct = client.monthlyFee > 0 ? (client.margin / client.monthlyFee) * 100 : 0
  const tenureDays = Math.floor((Date.now() - new Date(client.startDate).getTime()) / 86400000)

  return (
    <Dialog open={!!client} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            <Briefcase className="w-5 h-5" /> {client.clientName}
            <Badge className={cn(STATUS_COLORS[client.status], "text-[10px] ml-1")}><StIcon className="w-2.5 h-2.5 mr-0.5" />{STATUS_LABELS[client.status] || client.status}</Badge>
            <Badge className={cn(TYPE_COLORS[client.clientType] || "bg-gray-100 text-gray-700", "text-[10px]")}>{TYPE_LABELS[client.clientType] || client.clientType}</Badge>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* Contact info */}
          <div className="grid sm:grid-cols-2 gap-2">
            <InfoCard label="Contact Person" value={client.contactName} icon={User} />
            <InfoCard label="Phone" value={client.contactPhone} icon={Phone} />
            <InfoCard label="Email" value={client.contactEmail} icon={Mail} />
            <InfoCard label="Plan Tier" value={PLAN_LABELS[client.planTier] || client.planTier} icon={Crown} />
          </div>

          {/* Financials snapshot */}
          <div className="grid sm:grid-cols-3 gap-2">
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] text-emerald-700 flex items-center gap-1"><IndianRupee className="w-3 h-3" /> Monthly Fee</div>
              <div className="text-xl font-bold text-emerald-900 mt-0.5">₹{Number(client.monthlyFee).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3 rounded-lg bg-red-50 border border-red-200">
              <div className="text-[10px] text-red-700 flex items-center gap-1"><DollarSign className="w-3 h-3" /> Cost Price</div>
              <div className="text-xl font-bold text-red-900 mt-0.5">₹{Number(client.costPrice).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3 rounded-lg bg-brand/10 border border-brand/30">
              <div className="text-[10px] text-brand flex items-center gap-1"><TrendingUp className="w-3 h-3" /> Margin</div>
              <div className="text-xl font-bold text-brand mt-0.5">₹{Number(client.margin).toLocaleString("en-IN")}</div>
              <div className="text-[10px] text-brand/70">{marginPct.toFixed(1)}% of MRR</div>
            </div>
          </div>

          {/* Tenure info */}
          <div className="grid sm:grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1"><Calendar className="w-3 h-3" /> Start Date</div>
              <div className="text-sm font-medium mt-0.5">{new Date(client.startDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {tenureDays}d ago</div>
            </div>
            {client.endDate && (
              <div className="p-2 rounded-lg bg-red-50 border border-red-200">
                <div className="text-[10px] text-red-700 flex items-center gap-1"><XCircle className="w-3 h-3" /> End Date</div>
                <div className="text-sm font-medium mt-0.5 text-red-900">{new Date(client.endDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</div>
              </div>
            )}
            {client.chatbotId && (
              <div className="p-2 rounded-lg bg-secondary/50">
                <div className="text-[10px] text-muted-foreground flex items-center gap-1"><Sparkles className="w-3 h-3" /> Provisioned Chatbot</div>
                <div className="text-sm font-medium mt-0.5 font-mono">{client.chatbotId}</div>
              </div>
            )}
          </div>

          {client.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{client.notes}</div>
            </div>
          )}

          {/* Quick status actions */}
          <div className="space-y-2">
            <Label>Quick Status Action</Label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Button size="sm" variant={client.status === "active" ? "default" : "outline"} disabled={saving || client.status === "active"} onClick={() => handleUpdateStatus("active")} className={client.status === "active" ? "bg-green-600 hover:bg-green-700 text-white" : ""}>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Active
              </Button>
              <Button size="sm" variant={client.status === "trial" ? "default" : "outline"} disabled={saving || client.status === "trial"} onClick={() => handleUpdateStatus("trial")} className={client.status === "trial" ? "bg-blue-600 hover:bg-blue-700 text-white" : ""}>
                <Clock className="w-3.5 h-3.5 mr-1" /> Trial
              </Button>
              <Button size="sm" variant={client.status === "suspended" ? "default" : "outline"} disabled={saving || client.status === "suspended"} onClick={() => handleUpdateStatus("suspended")} className={client.status === "suspended" ? "bg-amber-600 hover:bg-amber-700 text-white" : ""}>
                <AlertTriangle className="w-3.5 h-3.5 mr-1" /> Suspend
              </Button>
              <Button size="sm" variant={client.status === "churned" ? "default" : "outline"} disabled={saving || client.status === "churned"} onClick={() => handleUpdateStatus("churned")} className={client.status === "churned" ? "bg-red-600 hover:bg-red-700 text-white" : "text-red-600 border-red-200 hover:bg-red-50"}>
                <UserMinus className="w-3.5 h-3.5 mr-1" /> Churn
              </Button>
            </div>
            <div className="text-[10px] text-muted-foreground">Suspending or churning will auto-stamp endDate. Reactivating to Active/Trial clears endDate.</div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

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
