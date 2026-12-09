"use client"

import { useEffect, useState } from "react"
import {
  Users, Building2, Calendar, Phone, Mail, MapPin, IndianRupee, TrendingUp,
  Plus, Trash2, Clock, CheckCircle2, AlertCircle, Home, Sparkles, Target, Award,
  ChevronRight, User, Phone as PhoneIcon, MessageSquare, CalendarCheck,
  LayoutDashboard, FileCheck2, HardHat, ShieldCheck, Calculator, BarChart3, Wallet,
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
import { Progress } from "@/components/ui/progress"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"
// New enterprise sub-tabs (FRONTEND-1) — each is a self-contained lazy-loaded component.
import { RealEstateDashboardTab } from "./real-estate-dashboard-tab"
import { RealEstateProjectsTab } from "./real-estate-projects-tab"
import { RealEstateVisitsTab } from "./real-estate-visits-tab"
import { RealEstateBookingsTab } from "./real-estate-bookings-tab"
import { RealEstateBrokersTab } from "./real-estate-brokers-tab"
import { RealEstateLeasesTab } from "./real-estate-leases-tab"
import { RealEstatePostSalesTab } from "./real-estate-postsales-tab"
import { RealEstateReraTab } from "./real-estate-rera-tab"
import { RealEstateEmiTab } from "./real-estate-emi-tab"
import { RealEstateReportsTab } from "./real-estate-reports-tab"
import { RealEstateAiTab } from "./real-estate-ai-tab"

const LEAD_STATUS_COLORS: Record<string, string> = {
  "new": "bg-blue-100 text-blue-700",
  "contacted": "bg-purple-100 text-purple-700",
  "qualified": "bg-green-100 text-green-700",
  "site-visit": "bg-amber-100 text-amber-700",
  "negotiation": "bg-orange-100 text-orange-700",
  "closed-won": "bg-green-200 text-green-800",
  "closed-lost": "bg-red-100 text-red-700",
}

const LEAD_STATUS_LABELS: Record<string, string> = {
  "new": "New",
  "contacted": "Contacted",
  "qualified": "Qualified",
  "site-visit": "Site Visit",
  "negotiation": "Negotiation",
  "closed-won": "Closed Won",
  "closed-lost": "Closed Lost",
}

const PRIORITY_COLORS: Record<string, string> = {
  "high": "bg-red-100 text-red-700",
  "medium": "bg-amber-100 text-amber-700",
  "low": "bg-gray-100 text-gray-700",
}

const PROPERTY_TYPES = ["1BHK", "2BHK", "3BHK", "4BHK", "Plot", "Villa", "Commercial", "Shop", "Office"]
const AMENITIES_LIST = ["Gym", "Swimming Pool", "Garden", "Covered Parking", "Open Parking", "Clubhouse", "Security", "Power Backup", "Lift", "CCTV", "Children's Play Area", "Jogging Track"]

export function CrmTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [leads, setLeads] = useState<any[]>([])
  const [properties, setProperties] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [leadDialogOpen, setLeadDialogOpen] = useState(false)
  const [propertyDialogOpen, setPropertyDialogOpen] = useState(false)
  const [selectedLead, setSelectedLead] = useState<any | null>(null)
  const [captureLoading, setCaptureLoading] = useState<string | null>(null)

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/crm/dashboard").then(setDashboard).catch(() => {})
    api.get<{ leads: any[] }>("/api/v1/crm/leads").then((l) => setLeads(l.leads)).catch(() => {})
    api.get<{ properties: any[] }>("/api/v1/crm/properties").then((p) => setProperties(p.properties)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  const handleCaptureLeads = async () => {
    setCaptureLoading("capturing")
    try {
      // Fetch all conversations and try to capture leads from them
      const convsRes = await api.get<{ conversations: any[] }>("/api/v1/conversations?pageSize=50")
      let captured = 0
      for (const conv of convsRes.conversations) {
        if (conv.messageCount >= 3) {
          try {
            const res = await api.post<{ captured?: boolean; lead?: any; updated?: boolean }>("/api/v1/crm/leads/capture", { conversationId: conv.id })
            if (res.captured || res.updated) captured++
          } catch {}
        }
      }
      toast.success(`Captured ${captured} lead(s) from conversations using AI analysis!`)
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setCaptureLoading(null)
    }
  }

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading CRM…</div>

  const s = dashboard?.summary || {}

  return (
    <div className="space-y-6">
      {/* Header with AI capture button */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">AI-Powered Lead Capture</div>
              <div className="text-sm text-muted-foreground">Your chatbot conversations are analyzed by AI to auto-extract qualified leads with budget, location, and property preferences.</div>
            </div>
          </div>
          <Button onClick={handleCaptureLeads} disabled={captureLoading === "capturing"} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {captureLoading === "capturing" ? "Analyzing…" : <><Sparkles className="w-4 h-4 mr-2" /> Capture leads from chats</>}
          </Button>
        </CardContent>
      </Card>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Leads" value={s.totalLeads || 0} icon={Users} accent />
        <StatCard label="Properties Listed" value={s.totalProperties || 0} icon={Building2} />
        <StatCard label="Upcoming Site Visits" value={s.upcomingSiteVisits || 0} icon={Calendar} />
        <StatCard label="Pending Follow-ups" value={s.upcomingFollowUps || 0} icon={Clock} />
      </div>

      {/* Pipeline value + conversion rate */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Pipeline Value</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{(s.pipelineValue / 10000000).toFixed(2)} Cr</div>
            <div className="text-xs text-muted-foreground mt-1">Estimated from {s.totalLeads} active leads' budgets</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Award className="w-4 h-4" /> Conversion Rate</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{s.conversionRate || 0}%</div>
            <div className="text-xs text-muted-foreground mt-1">{s.convertedLeads || 0} deals won</div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="dashboard">
        <TabsList className="flex-wrap h-auto justify-start gap-1">
          <TabsTrigger value="dashboard"><LayoutDashboard className="w-4 h-4 mr-1.5" />Dashboard</TabsTrigger>
          <TabsTrigger value="leads"><Users className="w-4 h-4 mr-1.5" />Leads ({leads.length})</TabsTrigger>
          <TabsTrigger value="properties"><Building2 className="w-4 h-4 mr-1.5" />Properties ({properties.length})</TabsTrigger>
          <TabsTrigger value="projects"><Building2 className="w-4 h-4 mr-1.5" />Projects</TabsTrigger>
          <TabsTrigger value="visits"><CalendarCheck className="w-4 h-4 mr-1.5" />Site Visits</TabsTrigger>
          <TabsTrigger value="bookings"><FileCheck2 className="w-4 h-4 mr-1.5" />Bookings</TabsTrigger>
          <TabsTrigger value="brokers"><Users className="w-4 h-4 mr-1.5" />Brokers</TabsTrigger>
          <TabsTrigger value="leases"><Home className="w-4 h-4 mr-1.5" />Leases</TabsTrigger>
          <TabsTrigger value="postsales"><HardHat className="w-4 h-4 mr-1.5" />Post-Sales</TabsTrigger>
          <TabsTrigger value="rera"><ShieldCheck className="w-4 h-4 mr-1.5" />RERA</TabsTrigger>
          <TabsTrigger value="emi"><Calculator className="w-4 h-4 mr-1.5" />EMI Calc</TabsTrigger>
          <TabsTrigger value="reports"><BarChart3 className="w-4 h-4 mr-1.5" />Reports</TabsTrigger>
          <TabsTrigger value="ai"><Sparkles className="w-4 h-4 mr-1.5" />AI Assistant</TabsTrigger>
        </TabsList>

        {/* 1. Dashboard sub-tab (NEW) — pulls /api/v1/crm/reports/summary */}
        <TabsContent value="dashboard" className="space-y-4">
          <RealEstateDashboardTab />
        </TabsContent>

        {/* 2. Leads tab (existing) */}
        <TabsContent value="leads" className="space-y-4">
          <div className="flex justify-end">
            <LeadDialog onSaved={loadAll} trigger={
              <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Lead</Button>
            } />
          </div>
          {leads.length === 0 ? (
            <EmptyState icon={Users} title="No leads yet" desc="Leads are auto-captured from chatbot conversations. Click 'Capture leads from chats' above, or add one manually." />
          ) : (
            <div className="space-y-2">
              {leads.map((lead) => (
                <Card key={lead.id} className="hover:border-brand/40 transition-colors cursor-pointer" >
                  <CardContent className="p-4" onClick={() => setSelectedLead(lead)}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="flex items-center justify-center w-10 h-10 rounded-full bg-brand/10 text-brand shrink-0">
                          <User className="w-5 h-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium">{lead.name || "Unknown"}</span>
                            <Badge className={cn(LEAD_STATUS_COLORS[lead.status] || "bg-gray-100", "text-[10px]")}>{LEAD_STATUS_LABELS[lead.status] || lead.status}</Badge>
                            <Badge className={cn(PRIORITY_COLORS[lead.priority] || "bg-gray-100", "text-[10px]")}>{lead.priority}</Badge>
                            {lead.source === "chat" && <Badge variant="secondary" className="text-[10px]"><Sparkles className="w-2.5 h-2.5 mr-0.5" />AI</Badge>}
                          </div>
                          <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                            {lead.phone && <span className="flex items-center gap-1"><PhoneIcon className="w-3 h-3" />{lead.phone}</span>}
                            {lead.budget && <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" />{lead.budget}</span>}
                            {lead.preferredLocation && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{lead.preferredLocation}</span>}
                            {lead.bHKPreference && <span className="flex items-center gap-1"><Home className="w-3 h-3" />{lead.bHKPreference}</span>}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs text-muted-foreground">Intent Score</div>
                        <div className={cn("text-lg font-bold", lead.qualificationScore >= 75 ? "text-red-600" : lead.qualificationScore >= 55 ? "text-green-600" : lead.qualificationScore >= 35 ? "text-amber-600" : "text-gray-400")}>{lead.qualificationScore}/100</div>
                        <div className="w-16"><Progress value={lead.qualificationScore} className="h-1.5" /></div>
                        {lead.qualificationScore >= 55 && <Badge className="bg-red-100 text-red-700 text-[9px] mt-0.5">QUALIFIED</Badge>}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* Properties tab */}
        <TabsContent value="properties" className="space-y-4">
          <div className="flex justify-end">
            <PropertyDialog onSaved={loadAll} trigger={
              <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Property</Button>
            } />
          </div>
          {properties.length === 0 ? (
            <EmptyState icon={Building2} title="No properties yet" desc="Add your property listings so the AI can recommend them to leads." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {properties.map((prop) => (
                <Card key={prop.id} className="hover:border-brand/40 transition-colors">
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between mb-2">
                      <Badge variant="secondary" className="text-[10px]">{prop.propertyType}</Badge>
                      <Badge className={cn(prop.status === "available" ? "bg-green-100 text-green-700" : prop.status === "booked" ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700", "text-[10px]")}>{prop.status}</Badge>
                    </div>
                    <div className="font-medium text-sm mb-1">{prop.title}</div>
                    <div className="text-xs text-muted-foreground flex items-center gap-1 mb-2"><MapPin className="w-3 h-3" />{prop.location}</div>
                    <div className="text-lg font-bold mb-1">₹{(prop.price / 10000000).toFixed(2)} Cr</div>
                    {prop.area && <div className="text-xs text-muted-foreground">{prop.area} · {prop.furnishing}</div>}
                    {prop.amenities?.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {prop.amenities.slice(0, 4).map((a: string) => <Badge key={a} variant="outline" className="text-[9px]">{a}</Badge>)}
                        {prop.amenities.length > 4 && <Badge variant="outline" className="text-[9px]">+{prop.amenities.length - 4}</Badge>}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {/* 4. Projects sub-tab (NEW) */}
        <TabsContent value="projects" className="space-y-4">
          <RealEstateProjectsTab />
        </TabsContent>

        {/* 5. Site Visits sub-tab (EXISTING + ENHANCE) — keep upcoming-visits list, add full Visits view */}
        <TabsContent value="visits" className="space-y-4">
          <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">Upcoming visits (from dashboard summary)</div>
          {dashboard?.upcomingSiteVisits?.length === 0 ? (
            <EmptyState icon={CalendarCheck} title="No scheduled site visits" desc="Schedule visits for your leads to view properties." />
          ) : (
            <div className="space-y-2">
              {dashboard?.upcomingSiteVisits?.map((visit: any) => (
                <Card key={visit.id}>
                  <CardContent className="p-4 flex items-center gap-3">
                    <div className="flex items-center justify-center w-10 h-10 rounded-full bg-amber-100 text-amber-700 shrink-0">
                      <CalendarCheck className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-sm">{visit.lead?.name || "Unknown lead"}</div>
                      <div className="text-xs text-muted-foreground">{visit.property?.title} · {visit.property?.location}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{new Date(visit.scheduledAt).toLocaleString()} · {visit.duration} min</div>
                    </div>
                    <Badge className="bg-amber-100 text-amber-700 text-[10px]">{visit.status}</Badge>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <div className="border-t border-border/40 pt-4 mt-4">
            <div className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">All visits — reschedule / complete workflow</div>
            <RealEstateVisitsTab />
          </div>
        </TabsContent>

        {/* 6. Bookings sub-tab (NEW) */}
        <TabsContent value="bookings" className="space-y-4">
          <RealEstateBookingsTab />
        </TabsContent>

        {/* 7. Brokers sub-tab (NEW) */}
        <TabsContent value="brokers" className="space-y-4">
          <RealEstateBrokersTab />
        </TabsContent>

        {/* 8. Leases sub-tab (NEW) */}
        <TabsContent value="leases" className="space-y-4">
          <RealEstateLeasesTab />
        </TabsContent>

        {/* 9. Post-Sales sub-tab (NEW) — construction / service / handover */}
        <TabsContent value="postsales" className="space-y-4">
          <RealEstatePostSalesTab />
        </TabsContent>

        {/* 10. RERA sub-tab (NEW) — portals + quarterly updates */}
        <TabsContent value="rera" className="space-y-4">
          <RealEstateReraTab />
        </TabsContent>

        {/* 11. EMI Calculator sub-tab (NEW) */}
        <TabsContent value="emi" className="space-y-4">
          <RealEstateEmiTab />
        </TabsContent>

        {/* 12. Reports sub-tab (NEW) — 7 report cards */}
        <TabsContent value="reports" className="space-y-4">
          <RealEstateReportsTab />
        </TabsContent>

        {/* 13. AI Assistant sub-tab (NEW) — 4 AI cards */}
        <TabsContent value="ai" className="space-y-4">
          <RealEstateAiTab />
        </TabsContent>
      </Tabs>

      {/* Lead detail dialog */}
      <LeadDetailDialog lead={selectedLead} onClose={() => setSelectedLead(null)} onSaved={loadAll} />
    </div>
  )
}

// ─── Lead create dialog ──────────────────────────────────────────────────────
function LeadDialog({ onSaved, trigger }: { onSaved: () => void; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    name: "", phone: "", email: "", budget: "", preferredLocation: "",
    propertyType: "", timeline: "", bHKPreference: "", furnishingPreference: "",
    loanRequired: false, notes: "", priority: "medium",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    setSaving(true)
    try {
      await api.post("/api/v1/crm/leads", form)
      toast.success("Lead added!")
      setOpen(false)
      setForm({ name: "", phone: "", email: "", budget: "", preferredLocation: "", propertyType: "", timeline: "", bHKPreference: "", furnishingPreference: "", loanRequired: false, notes: "", priority: "medium" })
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
          <DialogTitle>Add Lead</DialogTitle>
          <DialogDescription>Manually add a lead, or use "Capture leads from chats" to auto-extract from AI conversations.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Raj Kumar" />
          </div>
          <div className="space-y-1.5">
            <Label>Phone</Label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Email</Label>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="raj@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Budget</Label>
            <Input value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="1-1.5 Cr" />
          </div>
          <div className="space-y-1.5">
            <Label>Preferred Location</Label>
            <Input value={form.preferredLocation} onChange={(e) => setForm({ ...form, preferredLocation: e.target.value })} placeholder="Andheri West, Mumbai" />
          </div>
          <div className="space-y-1.5">
            <Label>BHK Preference</Label>
            <Select value={form.bHKPreference} onValueChange={(v) => setForm({ ...form, bHKPreference: v })}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {PROPERTY_TYPES.filter(t => t.includes("BHK")).map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Property Type</Label>
            <Select value={form.propertyType} onValueChange={(v) => setForm({ ...form, propertyType: v })}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {PROPERTY_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Timeline</Label>
            <Select value={form.timeline} onValueChange={(v) => setForm({ ...form, timeline: v })}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Immediate">Immediate (within 1 month)</SelectItem>
                <SelectItem value="3 months">3 months</SelectItem>
                <SelectItem value="6 months">6 months</SelectItem>
                <SelectItem value="1 year">1 year</SelectItem>
                <SelectItem value="Just exploring">Just exploring</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Furnishing</Label>
            <Select value={form.furnishingPreference} onValueChange={(v) => setForm({ ...form, furnishingPreference: v })}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Furnished">Furnished</SelectItem>
                <SelectItem value="Semi-furnished">Semi-furnished</SelectItem>
                <SelectItem value="Unfurnished">Unfurnished</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Priority</Label>
            <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Wants covered parking, gym, near metro..." />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" id="loanReq" checked={form.loanRequired} onChange={(e) => setForm({ ...form, loanRequired: e.target.checked })} />
            <Label htmlFor="loanReq">Loan required (home loan)</Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Save Lead"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Property create dialog ─────────────────────────────────────────────────
function PropertyDialog({ onSaved, trigger }: { onSaved: () => void; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    title: "", propertyType: "2BHK", location: "", city: "", area: "", price: 0,
    furnishing: "semi-furnished", floor: "", facing: "", configuration: "",
    description: "", amenities: [] as string[], status: "available",
    reraRegistered: false, readyToMove: true, parkingCount: 0,
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.title || !form.location || !form.price) {
      toast.error("Title, location and price are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/properties", form)
      toast.success("Property added!")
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
          <DialogTitle>Add Property</DialogTitle>
          <DialogDescription>Add a property listing. The AI chatbot will recommend these to leads based on their preferences.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Title *</Label>
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="2BHK in Lokhandwala, Andheri West" />
          </div>
          <div className="space-y-1.5">
            <Label>Property Type *</Label>
            <Select value={form.propertyType} onValueChange={(v) => setForm({ ...form, propertyType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PROPERTY_TYPES.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Configuration</Label>
            <Input value={form.configuration} onChange={(e) => setForm({ ...form, configuration: e.target.value })} placeholder="2BHK, 2 baths, 1 balcony" />
          </div>
          <div className="space-y-1.5">
            <Label>Location *</Label>
            <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Lokhandwala, Andheri West" />
          </div>
          <div className="space-y-1.5">
            <Label>City</Label>
            <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Mumbai" />
          </div>
          <div className="space-y-1.5">
            <Label>Area</Label>
            <Input value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} placeholder="720 sqft" />
          </div>
          <div className="space-y-1.5">
            <Label>Floor</Label>
            <Input value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} placeholder="5th of 12" />
          </div>
          <div className="space-y-1.5">
            <Label>Price (₹) *</Label>
            <Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })} placeholder="13500000" />
          </div>
          <div className="space-y-1.5">
            <Label>Furnishing</Label>
            <Select value={form.furnishing} onValueChange={(v) => setForm({ ...form, furnishing: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="furnished">Furnished</SelectItem>
                <SelectItem value="semi-furnished">Semi-furnished</SelectItem>
                <SelectItem value="unfurnished">Unfurnished</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Amenities</Label>
            <div className="flex flex-wrap gap-2">
              {AMENITIES_LIST.map(a => {
                const selected = form.amenities.includes(a)
                return (
                  <button key={a} type="button" onClick={() => {
                    setForm({ ...form, amenities: selected ? form.amenities.filter(x => x !== a) : [...form.amenities, a] })
                  }} className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-brand text-brand-foreground border-brand" : "bg-background border-border")}>
                    {a}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="Spacious 2BHK with cross ventilation, modular kitchen, and covered parking..." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Save Property"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Lead detail dialog ──────────────────────────────────────────────────────
function LeadDetailDialog({ lead, onClose, onSaved }: { lead: any | null; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (lead) setStatus(lead.status)
  }, [lead])

  const handleUpdateStatus = async () => {
    setSaving(true)
    try {
      await api.patch(`/api/v1/crm/leads/${lead.id}`, { status })
      toast.success("Lead status updated")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  if (!lead) return null

  return (
    <Dialog open={!!lead} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <User className="w-5 h-5" /> {lead.name || "Unknown Lead"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* Contact info */}
          <div className="grid sm:grid-cols-2 gap-3">
            {lead.phone && <div className="flex items-center gap-2 p-2 rounded-lg bg-secondary/50"><PhoneIcon className="w-4 h-4 text-muted-foreground" /><span className="text-sm">{lead.phone}</span></div>}
            {lead.email && <div className="flex items-center gap-2 p-2 rounded-lg bg-secondary/50"><Mail className="w-4 h-4 text-muted-foreground" /><span className="text-sm">{lead.email}</span></div>}
          </div>

          {/* Qualification fields */}
          <div className="grid sm:grid-cols-2 gap-3">
            {lead.budget && <InfoCard label="Budget" value={lead.budget} icon={IndianRupee} />}
            {lead.preferredLocation && <InfoCard label="Preferred Location" value={lead.preferredLocation} icon={MapPin} />}
            {lead.bHKPreference && <InfoCard label="BHK Preference" value={lead.bHKPreference} icon={Home} />}
            {lead.propertyType && <InfoCard label="Property Type" value={lead.propertyType} icon={Building2} />}
            {lead.timeline && <InfoCard label="Timeline" value={lead.timeline} icon={Clock} />}
            {lead.furnishingPreference && <InfoCard label="Furnishing" value={lead.furnishingPreference} icon={Home} />}
            <InfoCard label="Loan Required" value={lead.loanRequired ? "Yes" : "No"} icon={IndianRupee} />
            <InfoCard label="Qualification Score" value={`${lead.qualificationScore}%`} icon={Target} />
          </div>

          {lead.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{lead.notes}</div>
            </div>
          )}

          {lead.conversationId && (
            <div className="p-3 rounded-lg bg-brand/5 border border-brand/20">
              <div className="text-xs font-medium text-brand mb-1 flex items-center gap-1"><Sparkles className="w-3 h-3" /> Auto-captured from chat</div>
              <div className="text-xs text-muted-foreground">This lead was automatically extracted from a customer conversation by AI.</div>
            </div>
          )}

          {/* Status update */}
          <div className="space-y-2">
            <Label>Update Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(LEAD_STATUS_LABELS).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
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
