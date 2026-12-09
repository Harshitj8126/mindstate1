"use client"

/**
 * Real Estate CRM — Post-Sales sub-tab (#9 of 13).
 *
 * Three inner sub-sections (using internal Tabs):
 *   1. Construction Updates  — list + add form
 *      GET/POST /api/v1/crm/construction-updates
 *   2. Service Requests      — list + assign + resolve
 *      GET/POST /api/v1/crm/service-requests
 *      POST /api/v1/crm/service-requests/[id]/assign
 *      POST /api/v1/crm/service-requests/[id]/resolve
 *   3. Handovers + Punch-list — list handovers, complete handover, resolve punch-list items
 *      GET/POST /api/v1/crm/handovers
 *      POST /api/v1/crm/handovers/[id]/complete
 *      POST /api/v1/crm/punch-list/[id]/resolve
 *
 * Each section loads its own data lazily and exposes inline action buttons.
 */

import { useEffect, useState } from "react"
import {
  HardHat, Wrench, Home, RefreshCw, Plus, CheckCircle2, UserPlus,
  AlertTriangle, ChevronDown, ChevronRight,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"
import {
  formatDate, formatDateTime, LoadingBlock, EmptyState,
  StatusBadge, Pill, SectionCard,
  SERVICE_REQUEST_STATUS_COLORS, SERVICE_PRIORITY_COLORS, HANDOVER_STATUS_COLORS, PUNCH_STATUS_COLORS,
} from "./real-estate-shared"

export function RealEstatePostSalesTab() {
  const [inner, setInner] = useState<"construction" | "service" | "handover">("construction")
  return (
    <div className="space-y-4">
      <Tabs value={inner} onValueChange={(v) => setInner(v as any)}>
        <TabsList className="w-full justify-start flex-wrap h-auto">
          <TabsTrigger value="construction"><HardHat className="w-4 h-4 mr-1.5" />Construction Updates</TabsTrigger>
          <TabsTrigger value="service"><Wrench className="w-4 h-4 mr-1.5" />Service Requests</TabsTrigger>
          <TabsTrigger value="handover"><Home className="w-4 h-4 mr-1.5" />Handovers + Punch-list</TabsTrigger>
        </TabsList>
        <TabsContent value="construction" className="mt-4"><ConstructionSection /></TabsContent>
        <TabsContent value="service" className="mt-4"><ServiceSection /></TabsContent>
        <TabsContent value="handover" className="mt-4"><HandoverSection /></TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Construction updates ────────────────────────────────────────────────────

interface ConstructionUpdate {
  id: string
  projectId?: string
  title: string
  description?: string
  milestone: string
  completionPct: number
  scheduledDate: string
  actualDate?: string
  createdAt: string
}

function ConstructionSection() {
  const [updates, setUpdates] = useState<ConstructionUpdate[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ updates: ConstructionUpdate[]; count: number }>("/api/v1/crm/construction-updates")
      setUpdates(res.updates || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load construction updates")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div className="text-sm text-muted-foreground">{updates.length} update{updates.length !== 1 ? "s" : ""}</div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
          <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-4 h-4 mr-1.5" />Add Update
          </Button>
        </div>
      </div>
      {loading ? (
        <LoadingBlock rows={3} />
      ) : updates.length === 0 ? (
        <EmptyState icon={HardHat} title="No construction updates" desc="Post periodic construction-progress updates to keep buyers informed and feed RERA quarterly filings." />
      ) : (
        <div className="space-y-2">
          {updates.map((u) => (
            <Card key={u.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-sm">{u.title}</div>
                    <div className="text-xs text-muted-foreground">Milestone: {u.milestone} · scheduled {formatDate(u.scheduledDate)} {u.actualDate && `· actual ${formatDate(u.actualDate)}`}</div>
                  </div>
                  <Badge variant="outline" className="text-[10px]">{u.completionPct}%</Badge>
                </div>
                {u.description && <div className="text-xs text-muted-foreground mt-1">{u.description}</div>}
                <Progress value={u.completionPct} className="h-1.5 mt-2" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <ConstructionAddDialog open={addOpen} setOpen={setAddOpen} onSaved={load} />
    </div>
  )
}

function ConstructionAddDialog({ open, setOpen, onSaved }: { open: boolean; setOpen: (o: boolean) => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    title: "", description: "", milestone: "", completionPct: 0,
    scheduledDate: "", actualDate: "", projectId: "",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.title || !form.milestone || !form.scheduledDate) {
      toast.error("Title, milestone, and scheduled date are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/construction-updates", {
        title: form.title,
        description: form.description || undefined,
        milestone: form.milestone,
        completionPct: Number(form.completionPct) || 0,
        scheduledDate: new Date(form.scheduledDate).toISOString(),
        actualDate: form.actualDate ? new Date(form.actualDate).toISOString() : undefined,
        projectId: form.projectId || undefined,
      })
      toast.success("Construction update added")
      setOpen(false)
      setForm({ title: "", description: "", milestone: "", completionPct: 0, scheduledDate: "", actualDate: "", projectId: "" })
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to add update")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Add construction update</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label>Title *</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Tower A — Plastering complete" /></div>
          <div className="space-y-1.5"><Label>Milestone *</Label><Input value={form.milestone} onChange={(e) => setForm({ ...form, milestone: e.target.value })} placeholder="Plastering" /></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Completion %</Label>
              <Input type="number" min={0} max={100} value={form.completionPct} onChange={(e) => setForm({ ...form, completionPct: parseInt(e.target.value) || 0 })} />
            </div>
            <div className="space-y-1.5">
              <Label>Scheduled Date *</Label>
              <Input type="date" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
            </div>
          </div>
          <div className="space-y-1.5"><Label>Actual Date</Label><Input type="date" value={form.actualDate} onChange={(e) => setForm({ ...form, actualDate: e.target.value })} /></div>
          <div className="space-y-1.5"><Label>Project ID (optional)</Label><Input value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })} placeholder="cmu..." /></div>
          <div className="space-y-1.5"><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Saving…" : "Add Update"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Service requests ───────────────────────────────────────────────────────

interface ServiceRequest {
  id: string
  bookingId?: string
  customerName: string
  customerPhone: string
  category: string
  description: string
  priority?: string
  status: string
  assignedTo?: string
  resolution?: string
  rating?: number
  createdAt: string
  resolvedAt?: string
}

function ServiceSection() {
  const [requests, setRequests] = useState<ServiceRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [assignTarget, setAssignTarget] = useState<ServiceRequest | null>(null)
  const [resolveTarget, setResolveTarget] = useState<ServiceRequest | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ serviceRequests: ServiceRequest[]; count: number }>("/api/v1/crm/service-requests")
      setRequests(res.serviceRequests || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load service requests")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div className="text-sm text-muted-foreground">{requests.length} request{requests.length !== 1 ? "s" : ""}</div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
          <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-4 h-4 mr-1.5" />New Request
          </Button>
        </div>
      </div>
      {loading ? (
        <LoadingBlock rows={3} />
      ) : requests.length === 0 ? (
        <EmptyState icon={Wrench} title="No service requests" desc="Customers raise complaints / maintenance requests. Assign and resolve from this view." />
      ) : (
        <div className="space-y-2">
          {requests.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-sm flex items-center gap-2 flex-wrap">
                      {r.customerName}
                      <Pill className={cn("capitalize", r.priority && SERVICE_PRIORITY_COLORS[r.priority])}>{r.priority || "medium"}</Pill>
                      <Badge variant="outline" className="text-[10px]">{r.category}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">{r.customerPhone}{r.assignedTo && ` · assigned to ${r.assignedTo}`}</div>
                    <div className="text-sm mt-1">{r.description}</div>
                    {r.resolution && (
                      <div className="mt-1.5 text-xs italic text-muted-foreground bg-secondary/40 p-2 rounded">
                        Resolution: {r.resolution}{r.rating && ` · rating ${r.rating}/5`}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <StatusBadge status={r.status} colorMap={SERVICE_REQUEST_STATUS_COLORS} />
                    <div className="flex gap-1.5">
                      {r.status !== "resolved" && r.status !== "closed" && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => setAssignTarget(r)}><UserPlus className="w-3.5 h-3.5 mr-1" />Assign</Button>
                          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setResolveTarget(r)}>
                            <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Resolve
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <ServiceAddDialog open={addOpen} setOpen={setAddOpen} onSaved={load} />
      <AssignDialog req={assignTarget} onClose={() => setAssignTarget(null)} onDone={load} />
      <ResolveDialog req={resolveTarget} onClose={() => setResolveTarget(null)} onDone={load} />
    </div>
  )
}

function ServiceAddDialog({ open, setOpen, onSaved }: { open: boolean; setOpen: (o: boolean) => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    customerName: "", customerPhone: "", category: "Plumbing",
    description: "", priority: "medium", bookingId: "",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.customerName || !form.customerPhone || !form.description) {
      toast.error("Customer name, phone, and description are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/service-requests", {
        customerName: form.customerName,
        customerPhone: form.customerPhone,
        category: form.category,
        description: form.description,
        priority: form.priority,
        bookingId: form.bookingId || undefined,
      })
      toast.success("Service request created")
      setOpen(false)
      setForm({ customerName: "", customerPhone: "", category: "Plumbing", description: "", priority: "medium", bookingId: "" })
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to create service request")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New service request</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Customer Name *</Label><Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} /></div>
            <div className="space-y-1.5"><Label>Customer Phone *</Label><Input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="+91 ..." /></div>
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["Plumbing", "Electrical", "Carpentry", "Painting", "Cleaning", "Appliance", "Structural", "Other"].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={form.priority} onValueChange={(v) => setForm({ ...form, priority: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="urgent">Urgent</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5"><Label>Description *</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} /></div>
          <div className="space-y-1.5"><Label>Booking ID (optional)</Label><Input value={form.bookingId} onChange={(e) => setForm({ ...form, bookingId: e.target.value })} placeholder="cmu..." /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AssignDialog({ req, onClose, onDone }: { req: ServiceRequest | null; onClose: () => void; onDone: () => void }) {
  const [assignedTo, setAssignedTo] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (req) setAssignedTo("") }, [req])

  const handleSave = async () => {
    if (!req || !assignedTo) return
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/service-requests/${req.id}/assign`, { assignedTo })
      toast.success("Assigned")
      onClose(); onDone()
    } catch (err: any) {
      toast.error(err.message || "Failed to assign")
    } finally {
      setSaving(false)
    }
  }

  if (!req) return null
  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Assign service request</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">{req.customerName} · {req.category}</div>
          <div className="space-y-1.5"><Label>Assign to *</Label><Input value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} placeholder="Vendor name / agent" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Saving…" : "Assign"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ResolveDialog({ req, onClose, onDone }: { req: ServiceRequest | null; onClose: () => void; onDone: () => void }) {
  const [resolution, setResolution] = useState("")
  const [rating, setRating] = useState("0")
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (req) { setResolution(""); setRating("0") } }, [req])

  const handleSave = async () => {
    if (!req || !resolution) {
      toast.error("Resolution note is required")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/service-requests/${req.id}/resolve`, {
        resolution,
        rating: rating !== "0" ? parseInt(rating) : undefined,
      })
      toast.success("Marked resolved")
      onClose(); onDone()
    } catch (err: any) {
      toast.error(err.message || "Failed to resolve")
    } finally {
      setSaving(false)
    }
  }

  if (!req) return null
  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Resolve service request</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">{req.customerName} · {req.category}</div>
          <div className="space-y-1.5"><Label>Resolution *</Label><Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} rows={3} placeholder="Describe the action taken..." /></div>
          <div className="space-y-1.5">
            <Label>Customer Rating (optional)</Label>
            <Select value={rating} onValueChange={setRating}>
              <SelectTrigger><SelectValue placeholder="No rating" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="0">No rating</SelectItem>
                {[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{"★".repeat(n)}{"☆".repeat(5 - n)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Saving…" : "Resolve"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Handovers + Punch-list ──────────────────────────────────────────────────

interface Handover {
  id: string
  bookingId: string
  scheduledAt?: string
  handoverLetterUrl?: string
  inspectionNotes?: string
  status: string
  createdAt: string
  completedAt?: string
  punchList?: PunchListItem[]
}

interface PunchListItem {
  id: string
  description: string
  category: string
  status: string
  resolution?: string
  assignedTo?: string
  createdAt: string
  resolvedAt?: string
}

function HandoverSection() {
  const [handovers, setHandovers] = useState<Handover[]>([])
  const [loading, setLoading] = useState(true)
  const [addOpen, setAddOpen] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [resolveTarget, setResolveTarget] = useState<{ handover: Handover; item: PunchListItem } | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ handovers: Handover[]; count: number }>("/api/v1/crm/handovers")
      setHandovers(res.handovers || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load handovers")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const complete = async (id: string) => {
    try {
      await api.post(`/api/v1/crm/handovers/${id}/complete`, {})
      toast.success("Handover completed")
      load()
    } catch (err: any) {
      toast.error(err.message || "Failed to complete handover")
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div className="text-sm text-muted-foreground">{handovers.length} handover{handovers.length !== 1 ? "s" : ""}</div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
          <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="w-4 h-4 mr-1.5" />New Handover
          </Button>
        </div>
      </div>
      {loading ? (
        <LoadingBlock rows={3} />
      ) : handovers.length === 0 ? (
        <EmptyState icon={Home} title="No handovers" desc="Schedule handovers for completed bookings. Each handover auto-seeds a 5-item punch-list for defect tracking." />
      ) : (
        <div className="space-y-2">
          {handovers.map((h) => {
            const openItems = (h.punchList || []).filter((p) => p.status === "open" || p.status === "in_progress").length
            const resolvedItems = (h.punchList || []).filter((p) => p.status === "resolved" || p.status === "closed").length
            const expanded = expandedId === h.id
            return (
              <Card key={h.id}>
                <CardContent className="p-4">
                  <button
                    className="w-full text-left flex items-start justify-between gap-2"
                    onClick={() => setExpandedId(expanded ? null : h.id)}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-sm flex items-center gap-2">
                        Booking {h.bookingId.slice(-8)}
                        <StatusBadge status={h.status} colorMap={HANDOVER_STATUS_COLORS} />
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        Scheduled: {formatDate(h.scheduledAt)}
                        {h.completedAt && ` · completed ${formatDate(h.completedAt)}`}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        Punch-list: {resolvedItems} resolved · {openItems} open · {(h.punchList || []).length} total
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {h.status !== "completed" && (
                        <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); complete(h.id) }}>
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Complete
                        </Button>
                      )}
                      {expanded ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                    </div>
                  </button>
                  {expanded && (
                    <div className="mt-3 pt-3 border-t border-border/40 space-y-2">
                      <div className="text-xs font-medium text-muted-foreground">Punch-list items</div>
                      {(h.punchList || []).length === 0 ? (
                        <div className="text-xs text-muted-foreground">No punch-list items.</div>
                      ) : (
                        h.punchList!.map((p) => (
                          <div key={p.id} className="flex items-start justify-between gap-2 p-2 rounded bg-secondary/30">
                            <div className="flex-1 min-w-0">
                              <div className="text-sm flex items-center gap-2">
                                {p.description}
                                <Pill className={cn("capitalize", PUNCH_STATUS_COLORS[p.status])}>{p.status}</Pill>
                              </div>
                              <div className="text-[11px] text-muted-foreground mt-0.5">
                                {p.category}{p.assignedTo ? ` · assigned ${p.assignedTo}` : ""}
                                {p.resolution && ` · resolved: ${p.resolution}`}
                              </div>
                            </div>
                            {p.status !== "resolved" && p.status !== "closed" && (
                              <Button size="sm" variant="outline" onClick={() => setResolveTarget({ handover: h, item: p })}>
                                Resolve
                              </Button>
                            )}
                          </div>
                        ))
                      )}
                      {h.inspectionNotes && (
                        <div className="text-xs text-muted-foreground mt-2 p-2 rounded bg-amber-50 border border-amber-200">
                          <span className="font-medium text-amber-900">Inspection notes:</span> {h.inspectionNotes}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
      <HandoverAddDialog open={addOpen} setOpen={setAddOpen} onSaved={load} />
      <PunchResolveDialog
        target={resolveTarget}
        onClose={() => setResolveTarget(null)}
        onDone={load}
      />
    </div>
  )
}

function HandoverAddDialog({ open, setOpen, onSaved }: { open: boolean; setOpen: (o: boolean) => void; onSaved: () => void }) {
  const [form, setForm] = useState({ bookingId: "", scheduledAt: "", inspectionNotes: "" })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.bookingId) {
      toast.error("Booking ID is required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/handovers", {
        bookingId: form.bookingId,
        scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : undefined,
        inspectionNotes: form.inspectionNotes || undefined,
      })
      toast.success("Handover created — 5 punch-list items auto-seeded")
      setOpen(false)
      setForm({ bookingId: "", scheduledAt: "", inspectionNotes: "" })
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to create handover")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New handover</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5"><Label>Booking ID *</Label><Input value={form.bookingId} onChange={(e) => setForm({ ...form, bookingId: e.target.value })} placeholder="cmu..." /></div>
          <div className="space-y-1.5"><Label>Scheduled Date</Label><Input type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} /></div>
          <div className="space-y-1.5"><Label>Inspection Notes</Label><Textarea value={form.inspectionNotes} onChange={(e) => setForm({ ...form, inspectionNotes: e.target.value })} rows={2} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Saving…" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PunchResolveDialog({
  target, onClose, onDone,
}: {
  target: { handover: Handover; item: PunchListItem } | null
  onClose: () => void
  onDone: () => void
}) {
  const [resolution, setResolution] = useState("")
  const [assignedTo, setAssignedTo] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (target) {
      setResolution("")
      setAssignedTo(target.item.assignedTo || "")
    }
  }, [target])

  const handleSave = async () => {
    if (!target || !resolution) {
      toast.error("Resolution note is required")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/punch-list/${target.item.id}/resolve`, {
        resolution,
        assignedTo: assignedTo || undefined,
      })
      toast.success("Punch-list item resolved")
      onClose(); onDone()
    } catch (err: any) {
      toast.error(err.message || "Failed to resolve")
    } finally {
      setSaving(false)
    }
  }

  if (!target) return null
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Resolve punch-list item</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">{target.item.description}</div>
          <div className="space-y-1.5"><Label>Resolution *</Label><Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} rows={3} /></div>
          <div className="space-y-1.5"><Label>Assigned To (optional)</Label><Input value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">{saving ? "Saving…" : "Resolve"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
