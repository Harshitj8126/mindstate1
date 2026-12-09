"use client"

import { useEffect, useMemo, useState } from "react"
import {
  ShoppingBag, Star, Award, IndianRupee, Plus, Trash2, Pencil, Phone,
  Sparkles, Search, User, Mail, MapPin, ChevronRight, TrendingUp,
  Calendar, Users, Gift, Zap, Crown, Target,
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
const TIERS = ["bronze", "silver", "gold", "platinum"] as const
type Tier = (typeof TIERS)[number]

const TIER_LABELS: Record<string, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  platinum: "Platinum",
}

const TIER_COLORS: Record<string, string> = {
  bronze: "bg-amber-100 text-amber-800 border-amber-200",
  silver: "bg-gray-100 text-gray-700 border-gray-200",
  gold: "bg-yellow-100 text-yellow-800 border-yellow-200",
  platinum: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200",
}

const TIER_ICONS: Record<string, any> = {
  bronze: Award,
  silver: Star,
  gold: Crown,
  platinum: Sparkles,
}

const TIER_THRESHOLDS: Record<string, number> = {
  bronze: 0,
  silver: 5000,
  gold: 15000,
  platinum: 40000,
}

function deriveTier(totalSpent: number): Tier {
  if (totalSpent >= TIER_THRESHOLDS.platinum) return "platinum"
  if (totalSpent >= TIER_THRESHOLDS.gold) return "gold"
  if (totalSpent >= TIER_THRESHOLDS.silver) return "silver"
  return "bronze"
}

// ─── Demo seed data ────────────────────────────────────────────────────────
const DEMO_CUSTOMERS = [
  { name: "Ramesh Patel", phone: "+91 98200 11223", email: "ramesh.patel@gmail.com", address: "Shop 4, Laxmi Road, Pune", pointsBalance: 4250, totalSpent: 48750, visitsCount: 38, tier: "gold", notes: "Monthly grocery shopper. Prefers Tata Tea Gold & Aashirvaad Atta." },
  { name: "Sunita Sharma", phone: "+91 98765 43210", email: "sunita.s@yahoo.in", address: "Flat 12, Saraswati Society, Kothrud", pointsBalance: 8900, totalSpent: 92400, visitsCount: 72, tier: "platinum", notes: "Bulk buyer — 5kg rice, oil, pulses monthly. Birthday 14 Aug." },
  { name: "Anil Kumar", phone: "+91 99300 55667", email: null, address: "Near Mandir, Karve Nagar", pointsBalance: 1200, totalSpent: 7200, visitsCount: 12, tier: "silver", notes: "Weekly vegetables + milk. WhatsApp orders via chatbot." },
  { name: "Lakshmi Iyer", phone: "+91 90040 67890", email: "lakshmi.iyer@outlook.com", address: "Bungalow 7, Model Colony", pointsBalance: 6150, totalSpent: 67300, visitsCount: 51, tier: "gold", notes: "Festive bulk buyer. Stocks up before Diwali & Pongal." },
  { name: "Mohammed Khan", phone: "+91 98112 33456", email: null, address: "Mohalla Road, Camp", pointsBalance: 480, totalSpent: 3100, visitsCount: 6, tier: "bronze", notes: "New customer. Walked in after WhatsApp promo." },
  { name: "Deepika Nair", phone: "+91 99001 22334", email: "deepika.n@gmail.com", address: "Flat 9B, Sunshine Apartments", pointsBalance: 18750, totalSpent: 184500, visitsCount: 124, tier: "platinum", notes: "Top customer. Family of 6. Buys premium brands — Aashirvaad Select, Tata Sampann." },
  { name: "Vikram Singh", phone: "+91 90090 11122", email: null, address: "Sector 22, Baner", pointsBalance: 2340, totalSpent: 15600, visitsCount: 18, tier: "silver", notes: "Bachelor. Instant noodles, biscuits, milk. Weekly restock." },
  { name: "Priya Deshmukh", phone: "+91 98180 55667", email: "priya.desh@live.in", address: "Lane 3, Erandwane", pointsBalance: 3680, totalSpent: 39800, visitsCount: 29, tier: "gold", notes: "Catering orders on weekends. Bulk spices & oil." },
  { name: "Arjun Mehta", phone: "+91 99700 88990", email: null, address: "Paud Road, Kothrud", pointsBalance: 920, totalSpent: 5400, visitsCount: 9, tier: "bronze", notes: "Student. Late-night snacks & cold drinks." },
  { name: "Meena Joshi", phone: "+91 98230 44556", email: "meena.joshi@gmail.com", address: "Society 11, Sahakar Nagar", pointsBalance: 7800, totalSpent: 81200, visitsCount: 64, tier: "platinum", notes: "Senior citizen. Monthly kit delivered. Calls before visit." },
  { name: "Suresh Kadam", phone: "+91 99600 12345", email: null, address: "Village Road, Warje", pointsBalance: 1640, totalSpent: 9800, visitsCount: 14, tier: "silver", notes: "Petty shop reseller. Buys 10-15 units of FMCG for his own counter." },
  { name: "Kavita Rao", phone: "+91 99890 67890", email: "kavita.rao@gmail.com", address: "Bungalow 3, Prabhat Road", pointsBalance: 11200, totalSpent: 121000, visitsCount: 89, tier: "platinum", notes: "Family orders 2x per week. Birthday 5 Sep — send gift hamper." },
]

// ─── Main RetailTab component ──────────────────────────────────────────────
export function RetailTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [customers, setCustomers] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [seedLoading, setSeedLoading] = useState(false)

  const [customerDialogOpen, setCustomerDialogOpen] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<any | null>(null)
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(null)

  const [search, setSearch] = useState("")
  const [tierFilter, setTierFilter] = useState<string>("all")

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/retail/dashboard").then(setDashboard).catch(() => {})
    api.get<{ customers: any[] }>("/api/v1/retail/loyalty").then((c) => setCustomers(c.customers)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  const handleLoadDemo = async () => {
    setSeedLoading(true)
    let added = 0
    try {
      for (const c of DEMO_CUSTOMERS) {
        try {
          await api.post("/api/v1/retail/loyalty", {
            name: c.name,
            phone: c.phone,
            email: c.email,
            address: c.address,
            pointsBalance: c.pointsBalance,
            totalSpent: c.totalSpent,
            visitsCount: c.visitsCount,
            tier: c.tier,
            notes: c.notes,
            // Set lastVisit within the last 25 days for variety
            lastVisit: new Date(Date.now() - Math.floor(Math.random() * 25) * 86400000).toISOString(),
          })
          added++
        } catch (err: any) {
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
            return
          }
        }
      }
      toast.success(`Loaded ${added} demo loyalty customers.`)
      loadAll()
      onRefresh()
    } finally {
      setSeedLoading(false)
    }
  }

  const filteredCustomers = useMemo(() => {
    return customers.filter(c => {
      if (tierFilter !== "all" && c.tier !== tierFilter) return false
      if (!search) return true
      const q = search.toLowerCase()
      return c.name?.toLowerCase().includes(q) ||
        c.phone?.toLowerCase().includes(q) ||
        c.email?.toLowerCase().includes(q) ||
        c.address?.toLowerCase().includes(q)
    })
  }, [customers, search, tierFilter])

  const handleDeleteCustomer = async (cust: any) => {
    if (!confirm(`Delete loyalty customer "${cust.name}"? Their points & spend history will be removed.`)) return
    try {
      await api.delete(`/api/v1/retail/loyalty/${cust.id}`)
      toast.success("Customer deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading Retail Loyalty module…</div>
  }

  const s = dashboard?.summary || {}
  const byTier = dashboard?.byTier || {}
  const tierTotal = Object.values(byTier).reduce((a: number, b: any) => a + (b || 0), 0) || 1

  return (
    <div className="space-y-6">
      {/* Header with demo loader */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Kirana / Retail Loyalty Program</div>
              <div className="text-sm text-muted-foreground">Track customer points, tiers (Bronze→Platinum) and lifetime spend. Customers earn points on every visit.</div>
            </div>
          </div>
          <Button onClick={handleLoadDemo} disabled={seedLoading} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {seedLoading ? "Seeding…" : <><Sparkles className="w-4 h-4 mr-2" /> Load demo data</>}
          </Button>
        </CardContent>
      </Card>

      {/* Summary stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Customers" value={s.totalCustomers || 0} icon={Users} accent />
        <StatCard label="Active (30 days)" value={s.activeCustomers || 0} icon={Zap} />
        <StatCard label="Points in Circulation" value={(s.totalPoints || 0).toLocaleString("en-IN")} icon={Star} />
        <StatCard label="Total Spent (Lifetime)" value={`₹${Number(s.totalSpent || 0).toLocaleString("en-IN")}`} icon={IndianRupee} />
      </div>

      {/* Detail cards: Avg spend, Avg visits, This month */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Avg Spend / Customer</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Math.round(s.avgSpentPerCustomer || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">Across {s.totalCustomers || 0} customers</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Target className="w-4 h-4" /> Avg Visits / Customer</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{(s.avgVisitsPerCustomer || 0).toFixed(1)}</div>
            <div className="text-xs text-muted-foreground mt-1">Total visits this period: {s.totalVisits || 0}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Calendar className="w-4 h-4" /> This Month</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{s.monthSignups || 0}</div>
            <div className="text-xs text-muted-foreground mt-1">new signups · ₹{Number(s.monthSpent || 0).toLocaleString("en-IN")} spent (active customers)</div>
          </CardContent>
        </Card>
      </div>

      {/* Tier pipeline */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Award className="w-4 h-4" /> Tier Breakdown</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-stretch gap-2">
            {TIERS.map((t, i) => {
              const Icon = TIER_ICONS[t]
              const count = byTier[t] || 0
              const pct = Math.round((count / (tierTotal as number)) * 100)
              return (
                <div key={t} className="flex items-center gap-2 flex-1 min-w-[160px]">
                  <div className={cn("flex-1 rounded-xl border p-3", TIER_COLORS[t])}>
                    <div className="flex items-center justify-between mb-1">
                      <Icon className="w-4 h-4" />
                      <span className="text-2xl font-bold">{count}</span>
                    </div>
                    <div className="text-[10px] uppercase tracking-wide font-medium">{TIER_LABELS[t]}</div>
                    <div className="text-[10px] opacity-70">≥ ₹{TIER_THRESHOLDS[t].toLocaleString("en-IN")} spent · {pct}%</div>
                    <Progress value={pct} className="h-1.5 mt-1.5" />
                  </div>
                  {i < TIERS.length - 1 && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="customers">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="customers"><ShoppingBag className="w-4 h-4 mr-2" /> Customers ({customers.length})</TabsTrigger>
          <TabsTrigger value="top"><Crown className="w-4 h-4 mr-2" /> Top Spenders</TabsTrigger>
          <TabsTrigger value="points"><Star className="w-4 h-4 mr-2" /> Top Points</TabsTrigger>
        </TabsList>

        {/* Customers tab */}
        <TabsContent value="customers" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name / phone / email…" className="pl-8 w-72" />
              </div>
              <Select value={tierFilter} onValueChange={setTierFilter}>
                <SelectTrigger className="w-40"><SelectValue placeholder="All tiers" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tiers</SelectItem>
                  {TIERS.map(t => <SelectItem key={t} value={t}>{TIER_LABELS[t]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <CustomerDialog
              open={customerDialogOpen}
              onOpenChange={(o) => { setCustomerDialogOpen(o); if (!o) setEditingCustomer(null) }}
              editing={editingCustomer}
              onSaved={() => { loadAll(); setCustomerDialogOpen(false); setEditingCustomer(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingCustomer(null); setCustomerDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Customer
                </Button>
              }
            />
          </div>
          {filteredCustomers.length === 0 ? (
            <EmptyState icon={ShoppingBag} title="No loyalty customers yet" desc="Add your kirana's regular customers with their phone numbers, or click 'Load demo data' to start with 12 sample customers across all 4 tiers." />
          ) : (
            <div className="space-y-2 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {filteredCustomers.map(c => {
                const TierIcon = TIER_ICONS[c.tier] || Award
                return (
                  <Card key={c.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand shrink-0">
                            <User className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm">{c.name}</span>
                              <Badge className={cn(TIER_COLORS[c.tier], "text-[10px]")}><TierIcon className="w-2.5 h-2.5 mr-0.5" />{TIER_LABELS[c.tier] || c.tier}</Badge>
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                              <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{c.phone}</span>
                              {c.email && <span className="flex items-center gap-1"><Mail className="w-3 h-3" />{c.email}</span>}
                              {c.address && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{c.address}</span>}
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-3 flex-wrap">
                              <span className="flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" />{Number(c.pointsBalance).toLocaleString("en-IN")} pts</span>
                              <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" />{Number(c.totalSpent).toLocaleString("en-IN")} spent</span>
                              <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{c.visitsCount} visits</span>
                              {c.lastVisit && <span className="flex items-center gap-1"><Zap className="w-3 h-3" />Last: {new Date(c.lastVisit).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}
                            </div>
                            {c.notes && <div className="text-xs text-muted-foreground mt-1 line-clamp-1 italic">"{c.notes}"</div>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button size="sm" variant="ghost" className="h-7" onClick={() => setSelectedCustomer(c)}>
                            <ChevronRight className="w-3 h-3 mr-1" /> Details
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingCustomer(c); setCustomerDialogOpen(true) }}>
                            <Pencil className="w-3 h-3" />
                          </Button>
                          <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteCustomer(c)}>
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

        {/* Top spenders tab */}
        <TabsContent value="top" className="space-y-4">
          {dashboard?.topCustomers?.length === 0 ? (
            <EmptyState icon={Crown} title="No spenders yet" desc="Add customers with their total spend to see top spenders here." />
          ) : (
            <div className="space-y-2">
              {(dashboard?.topCustomers || []).map((c: any, i: number) => (
                <Card key={c.id} className={cn(i === 0 && "border-amber-200 bg-amber-50/30")}>
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className={cn("flex items-center justify-center w-10 h-10 rounded-full font-bold text-sm shrink-0",
                      i === 0 ? "bg-amber-200 text-amber-900" : i === 1 ? "bg-gray-200 text-gray-700" : i === 2 ? "bg-yellow-200 text-yellow-900" : "bg-muted text-muted-foreground")}>
                      #{i + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{c.name}</span>
                        <Badge className={cn(TIER_COLORS[c.tier], "text-[10px]")}>{TIER_LABELS[c.tier] || c.tier}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{c.phone}</span>
                        <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{c.visitsCount} visits</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-bold">₹{Number(c.totalSpent).toLocaleString("en-IN")}</div>
                      <div className="text-[10px] text-muted-foreground">lifetime spent</div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Top points tab */}
        <TabsContent value="points" className="space-y-4">
          {dashboard?.topByPoints?.length === 0 ? (
            <EmptyState icon={Star} title="No points balances yet" desc="Add customers with their points balance to see top points holders here." />
          ) : (
            <div className="space-y-2">
              {(dashboard?.topByPoints || []).map((c: any, i: number) => (
                <Card key={c.id} className={cn(i === 0 && "border-fuchsia-200 bg-fuchsia-50/30")}>
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className="flex items-center justify-center w-10 h-10 rounded-full bg-fuchsia-100 text-fuchsia-700 shrink-0">
                      <Star className={cn("w-5 h-5", i === 0 && "fill-fuchsia-500 text-fuchsia-500")} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">{c.name}</span>
                        <Badge className={cn(TIER_COLORS[c.tier], "text-[10px]")}>{TIER_LABELS[c.tier] || c.tier}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{c.phone}</span>
                        <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" />₹{Number(c.totalSpent).toLocaleString("en-IN")} spent</span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-bold flex items-center gap-1 justify-end"><Star className="w-4 h-4 text-amber-500 fill-amber-500" />{Number(c.pointsBalance).toLocaleString("en-IN")}</div>
                      <div className="text-[10px] text-muted-foreground">points balance</div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Customer detail dialog */}
      <CustomerDetailDialog
        customer={selectedCustomer}
        onClose={() => setSelectedCustomer(null)}
        onSaved={loadAll}
      />
    </div>
  )
}

// ─── Customer Add/Edit Dialog ────────────────────────────────────────────────
function CustomerDialog({
  open, onOpenChange, editing, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const [form, setForm] = useState({
    name: "", phone: "", email: "", address: "",
    pointsBalance: 0, totalSpent: 0, visitsCount: 0,
    tier: "" as string, notes: "",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name || "",
        phone: editing.phone || "",
        email: editing.email || "",
        address: editing.address || "",
        pointsBalance: editing.pointsBalance || 0,
        totalSpent: editing.totalSpent || 0,
        visitsCount: editing.visitsCount || 0,
        tier: editing.tier || "bronze",
        notes: editing.notes || "",
      })
    } else {
      setForm({
        name: "", phone: "", email: "", address: "",
        pointsBalance: 0, totalSpent: 0, visitsCount: 0,
        tier: "", notes: "",
      })
    }
  }, [editing, open])

  const computedTier = form.tier || deriveTier(form.totalSpent)

  const handleSave = async () => {
    if (!form.name || !form.phone) {
      toast.error("Name and phone are required")
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: form.name,
        phone: form.phone,
        email: form.email || null,
        address: form.address || null,
        pointsBalance: Number(form.pointsBalance) || 0,
        totalSpent: Number(form.totalSpent) || 0,
        visitsCount: Number(form.visitsCount) || 0,
        tier: form.tier || undefined,
        notes: form.notes || null,
      }
      if (editing) {
        await api.patch(`/api/v1/retail/loyalty/${editing.id}`, payload)
        toast.success("Customer updated!")
      } else {
        await api.post("/api/v1/retail/loyalty", payload)
        toast.success("Customer added!")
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
          <DialogTitle className="flex items-center gap-2"><ShoppingBag className="w-4 h-4" /> {editing ? "Edit Loyalty Customer" : "Add Loyalty Customer"}</DialogTitle>
          <DialogDescription>One phone number = one loyalty account. Tier auto-promotes when lifetime spend crosses the tier threshold.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ramesh Patel" />
          </div>
          <div className="space-y-1.5">
            <Label>Phone *</Label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 98765 43210" />
          </div>
          <div className="space-y-1.5">
            <Label>Email</Label>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="ramesh@gmail.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Address</Label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Shop 4, Laxmi Road, Pune" />
          </div>
          <div className="space-y-1.5">
            <Label>Points Balance</Label>
            <Input type="number" value={form.pointsBalance} onChange={(e) => setForm({ ...form, pointsBalance: parseInt(e.target.value) || 0 })} placeholder="0" />
          </div>
          <div className="space-y-1.5">
            <Label>Total Spent (₹)</Label>
            <Input type="number" value={form.totalSpent} onChange={(e) => setForm({ ...form, totalSpent: parseFloat(e.target.value) || 0 })} placeholder="0" />
          </div>
          <div className="space-y-1.5">
            <Label>Visits Count</Label>
            <Input type="number" value={form.visitsCount} onChange={(e) => setForm({ ...form, visitsCount: parseInt(e.target.value) || 0 })} placeholder="0" />
          </div>
          <div className="space-y-1.5">
            <Label>Tier</Label>
            <Select value={form.tier} onValueChange={(v) => setForm({ ...form, tier: v })}>
              <SelectTrigger><SelectValue placeholder="Auto-derive from spend" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="bronze">Bronze (₹0+)</SelectItem>
                <SelectItem value="silver">Silver (₹5,000+)</SelectItem>
                <SelectItem value="gold">Gold (₹15,000+)</SelectItem>
                <SelectItem value="platinum">Platinum (₹40,000+)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Preferences, birthday, bulk buyer, etc." />
          </div>
          <div className="sm:col-span-2 p-2 rounded-lg bg-secondary/50 text-xs flex items-center gap-2">
            <Award className="w-4 h-4 text-brand" />
            <span>Computed tier (if you don't pick): <Badge className={cn(TIER_COLORS[computedTier], "ml-1 text-[10px]")}>{TIER_LABELS[computedTier]}</Badge></span>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Add Customer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Customer Detail Dialog (points + spend actions) ─────────────────────────
function CustomerDetailDialog({
  customer, onClose, onSaved,
}: {
  customer: any | null
  onClose: () => void
  onSaved: () => void
}) {
  const [pointsDelta, setPointsDelta] = useState<string>("")
  const [spendAmount, setSpendAmount] = useState<string>("")
  const [saving, setSaving] = useState<"points" | "spend" | null>(null)
  const [status, setStatus] = useState<string>("")

  useEffect(() => {
    if (customer) {
      setStatus(customer.tier || "bronze")
      setPointsDelta("")
      setSpendAmount("")
    }
  }, [customer])

  const handleAddPoints = async () => {
    const delta = parseInt(pointsDelta)
    if (!delta || delta === 0) {
      toast.error("Enter a non-zero points value (positive to earn, negative to redeem)")
      return
    }
    setSaving("points")
    try {
      await api.patch(`/api/v1/retail/loyalty/${customer.id}`, { addPoints: delta })
      toast.success(`${delta > 0 ? "Added" : "Redeemed"} ${Math.abs(delta)} points`)
      setPointsDelta("")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(null)
    }
  }

  const handleLogSpend = async () => {
    const amt = parseFloat(spendAmount)
    if (!amt || amt <= 0) {
      toast.error("Enter a valid spend amount")
      return
    }
    setSaving("spend")
    try {
      await api.patch(`/api/v1/retail/loyalty/${customer.id}`, { addSpend: amt })
      toast.success(`Logged ₹${amt.toLocaleString("en-IN")} visit`)
      setSpendAmount("")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(null)
    }
  }

  const handleUpdateTier = async () => {
    setSaving("points")
    try {
      await api.patch(`/api/v1/retail/loyalty/${customer.id}`, { tier: status })
      toast.success("Tier updated")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(null)
    }
  }

  if (!customer) return null
  const TierIcon = TIER_ICONS[customer.tier] || Award

  return (
    <Dialog open={!!customer} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <User className="w-5 h-5" /> {customer.name}
            <Badge className={cn(TIER_COLORS[customer.tier], "text-[10px] ml-1")}><TierIcon className="w-2.5 h-2.5 mr-0.5" />{TIER_LABELS[customer.tier] || customer.tier}</Badge>
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* Contact info */}
          <div className="grid sm:grid-cols-2 gap-2">
            {customer.phone && <InfoCard label="Phone" value={customer.phone} icon={Phone} />}
            {customer.email && <InfoCard label="Email" value={customer.email} icon={Mail} />}
          </div>
          {customer.address && (
            <div className="p-2 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1"><MapPin className="w-3 h-3" /> Address</div>
              <div className="text-sm font-medium mt-0.5">{customer.address}</div>
            </div>
          )}

          {/* Points + spend snapshot */}
          <div className="grid sm:grid-cols-3 gap-2">
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-[10px] text-amber-700 flex items-center gap-1"><Star className="w-3 h-3" /> Points</div>
              <div className="text-xl font-bold text-amber-900 mt-0.5">{Number(customer.pointsBalance).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] text-emerald-700 flex items-center gap-1"><IndianRupee className="w-3 h-3" /> Lifetime Spent</div>
              <div className="text-xl font-bold text-emerald-900 mt-0.5">₹{Number(customer.totalSpent).toLocaleString("en-IN")}</div>
            </div>
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
              <div className="text-[10px] text-blue-700 flex items-center gap-1"><Calendar className="w-3 h-3" /> Visits</div>
              <div className="text-xl font-bold text-blue-900 mt-0.5">{customer.visitsCount}</div>
            </div>
          </div>

          {customer.lastVisit && (
            <div className="text-xs text-muted-foreground flex items-center gap-1">
              <Zap className="w-3 h-3" /> Last visit: {new Date(customer.lastVisit).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
            </div>
          )}

          {customer.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{customer.notes}</div>
            </div>
          )}

          {/* Quick actions */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-2 p-3 rounded-lg bg-secondary/30">
              <Label className="flex items-center gap-1"><Gift className="w-3 h-3" /> Add / Redeem Points</Label>
              <div className="flex gap-2">
                <Input type="number" value={pointsDelta} onChange={(e) => setPointsDelta(e.target.value)} placeholder="e.g. 100 or -50" />
                <Button onClick={handleAddPoints} disabled={saving === "points"} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  {saving === "points" ? "…" : "Apply"}
                </Button>
              </div>
              <div className="text-[10px] text-muted-foreground">Positive = earn, negative = redeem. Redeem never goes below 0.</div>
            </div>
            <div className="space-y-2 p-3 rounded-lg bg-secondary/30">
              <Label className="flex items-center gap-1"><ShoppingBag className="w-3 h-3" /> Log a Visit / Spend</Label>
              <div className="flex gap-2">
                <Input type="number" value={spendAmount} onChange={(e) => setSpendAmount(e.target.value)} placeholder="₹ amount" />
                <Button onClick={handleLogSpend} disabled={saving === "spend"} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  {saving === "spend" ? "…" : "Log"}
                </Button>
              </div>
              <div className="text-[10px] text-muted-foreground">Bumps totalSpent + visitsCount + lastVisit=now, auto-promotes tier if eligible.</div>
            </div>
          </div>

          {/* Tier override */}
          <div className="space-y-2">
            <Label>Manual Tier Override</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {TIERS.map(t => <SelectItem key={t} value={t}>{TIER_LABELS[t]} (₹{TIER_THRESHOLDS[t].toLocaleString("en-IN")}+)</SelectItem>)}
              </SelectContent>
            </Select>
            <Button onClick={handleUpdateTier} disabled={saving === "points"} variant="outline" className="w-full">
              {saving === "points" ? "Updating…" : "Update Tier"}
            </Button>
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
