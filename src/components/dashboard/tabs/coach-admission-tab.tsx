"use client"

// src/components/dashboard/tabs/coach-admission-tab.tsx
//
// Phase 2 — Coaching ERP Operations Core
// Sub-tabs: Leads | Admissions

import { useEffect, useState } from "react"
import {
  UserPlus, GraduationCap, Plus, Eye, ArrowRight, Loader2, TrendingUp, Clock,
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
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

const LEAD_STATUSES = ["new", "contacted", "visited", "demo_attended", "converted", "lost"]
const LEAD_SOURCES = ["website", "whatsapp", "walk_in", "referral", "google_form", "hoarding", "pamphlet"]
const COURSES = ["JEE Main", "JEE Advanced", "NEET", "CET", "Foundation 11th", "Foundation 10th"]
const ADM_STATUSES = ["initiated", "documents_pending", "fee_pending", "enrolled", "cancelled"]

const FUNNEL_STAGES: { key: string; label: string; color: string }[] = [
  { key: "new", label: "New", color: "bg-blue-100 text-blue-700" },
  { key: "contacted", label: "Contacted", color: "bg-cyan-100 text-cyan-700" },
  { key: "visited", label: "Visited", color: "bg-amber-100 text-amber-700" },
  { key: "demo_attended", label: "Demo", color: "bg-orange-100 text-orange-700" },
  { key: "converted", label: "Converted", color: "bg-emerald-100 text-emerald-700" },
  { key: "lost", label: "Lost", color: "bg-red-100 text-red-700" },
]

export function CoachAdmissionTab() {
  return (
    <Tabs defaultValue="leads" className="w-full">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="leads"><UserPlus className="w-4 h-4 mr-2" /> Leads</TabsTrigger>
        <TabsTrigger value="admissions"><GraduationCap className="w-4 h-4 mr-2" /> Admissions</TabsTrigger>
      </TabsList>
      <TabsContent value="leads" className="mt-4"><LeadsPanel /></TabsContent>
      <TabsContent value="admissions" className="mt-4"><AdmissionsPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Leads panel ──────────────────────────────────────────────────────────
function LeadsPanel() {
  const [leads, setLeads] = useState<any[]>([])
  const [funnel, setFunnel] = useState<any>({ funnel: { new: 0, contacted: 0, visited: 0, demo_attended: 0, converted: 0, lost: 0 } })
  const [stats, setStats] = useState<any>({ bySource: {}, byAssignedTo: {}, byCourseInterest: {} })
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [editLead, setEditLead] = useState<any | null>(null)
  const [convertLead, setConvertLead] = useState<any | null>(null)
  const [form, setForm] = useState<any>({ name: "", phone: "", email: "", courseInterest: "JEE Main", source: "walk_in", assignedTo: "" })

  const load = () => {
    setLoading(true)
    Promise.all([
      api.get<{ rows: any[] }>("/api/v1/coaching/leads?limit=100"),
      api.get<any>("/api/v1/coaching/leads/funnel"),
      api.get<any>("/api/v1/coaching/leads/conversion-stats"),
    ]).then(([l, f, s]) => {
      setLeads(l.rows || [])
      setFunnel(f || { funnel: {} })
      setStats(s || { bySource: {}, byAssignedTo: {}, byCourseInterest: {} })
    }).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    try {
      await api.post("/api/v1/coaching/leads", form)
      toast.success("Lead created")
      setCreateOpen(false)
      setForm({ name: "", phone: "", email: "", courseInterest: "JEE Main", source: "walk_in", assignedTo: "" })
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Leads ({leads.length})</h3>
        <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> New Lead</Button>
      </div>

      {/* Funnel cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {FUNNEL_STAGES.map((s) => (
          <Card key={s.key}>
            <CardContent className="p-3 text-center">
              <Badge className={s.color}>{s.label}</Badge>
              <p className="text-2xl font-bold mt-2">{funnel?.funnel?.[s.key] || 0}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Conversion stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">By Source</CardTitle></CardHeader>
          <CardContent className="p-3 pt-0">
            <StatTable data={stats.bySource} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">By Assigned To</CardTitle></CardHeader>
          <CardContent className="p-3 pt-0">
            <StatTable data={stats.byAssignedTo} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm">By Course Interest</CardTitle></CardHeader>
          <CardContent className="p-3 pt-0">
            <StatTable data={stats.byCourseInterest} />
          </CardContent>
        </Card>
      </div>

      {/* Lead list */}
      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : leads.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No leads yet. Click "New Lead" to create one.</CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>
                    <th className="text-left p-3">Name</th><th className="text-left p-3">Phone</th>
                    <th className="text-left p-3">Course</th><th className="text-left p-3">Source</th>
                    <th className="text-center p-3">Status</th><th className="text-right p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((l) => (
                    <tr key={l.id} className="border-t">
                      <td className="p-3">{l.name}</td><td className="p-3">{l.phone}</td>
                      <td className="p-3">{l.courseInterest || "—"}</td>
                      <td className="p-3">{l.source}</td>
                      <td className="text-center p-3"><Badge className={l.status === "converted" ? "bg-emerald-100 text-emerald-700" : l.status === "lost" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}>{l.status}</Badge></td>
                      <td className="text-right p-3">
                        <Button size="sm" variant="outline" onClick={() => setEditLead(l)}><Eye className="w-4 h-4 mr-1" /> Edit</Button>
                        {l.status !== "converted" && l.status !== "lost" && (
                          <Button size="sm" className="ml-1" onClick={() => setConvertLead(l)}><ArrowRight className="w-4 h-4 mr-1" /> Convert</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New Lead</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><Label>Phone *</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div className="col-span-2"><Label>Email</Label><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div><Label>Course Interest</Label>
              <Select value={form.courseInterest} onValueChange={(v) => setForm({ ...form, courseInterest: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{COURSES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Source</Label>
              <Select value={form.source} onValueChange={(v) => setForm({ ...form, source: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{LEAD_SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2"><Label>Assigned To (userId)</Label><Input value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit/Advance dialog */}
      {editLead && <EditLeadDialog lead={editLead} onClose={() => setEditLead(null)} onUpdated={load} />}

      {/* Convert dialog */}
      {convertLead && <ConvertLeadDialog lead={convertLead} onClose={() => setConvertLead(null)} onConverted={load} />}
    </div>
  )
}

function StatTable({ data }: { data: Record<string, { total: number; converted: number }> }) {
  const entries = Object.entries(data || {})
  if (entries.length === 0) return <p className="text-xs text-muted-foreground">No data.</p>
  return (
    <table className="w-full text-xs">
      <thead><tr><th className="text-left pb-1">Group</th><th className="text-right pb-1">Total</th><th className="text-right pb-1">Conv.</th></tr></thead>
      <tbody>
        {entries.map(([k, v]) => (
          <tr key={k} className="border-t">
            <td className="py-1">{k}</td><td className="text-right">{v.total}</td><td className="text-right">{v.converted}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function EditLeadDialog({ lead, onClose, onUpdated }: { lead: any; onClose: () => void; onUpdated: () => void }) {
  const [status, setStatus] = useState(lead.status || "new")
  const [note, setNote] = useState("")
  const [followupDate, setFollowupDate] = useState("")

  const handleSave = async () => {
    try {
      await api.patch(`/api/v1/coaching/leads/${lead.id}`, {
        status, note: note || undefined, followupDate: followupDate || undefined,
      })
      toast.success("Lead updated")
      onClose(); onUpdated()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Edit Lead — {lead.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Advance Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{LEAD_STATUSES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label>Followup Date</Label><Input type="date" value={followupDate} onChange={(e) => setFollowupDate(e.target.value)} /></div>
          <div><Label>Followup Note</Label><Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Notes for this followup..." /></div>
        </div>
        <DialogFooter><Button onClick={handleSave}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ConvertLeadDialog({ lead, onClose, onConverted }: { lead: any; onClose: () => void; onConverted: () => void }) {
  const [form, setForm] = useState<any>({ proposedStartDate: "", feeQuoted: 50000, scholarshipPercent: 0, finalFee: 50000, batchId: "none" })
  const [batches, setBatches] = useState<any[]>([])

  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])

  const handleConvert = async () => {
    try {
      const result = await api.post<{ admissionId: string }>(`/api/v1/coaching/leads/${lead.id}/convert`, {
        proposedStartDate: form.proposedStartDate,
        feeQuoted: Number(form.feeQuoted),
        scholarshipPercent: Number(form.scholarshipPercent) || 0,
        finalFee: Number(form.finalFee),
        batchId: form.batchId === "none" ? null : form.batchId,
      })
      toast.success(`Lead converted → admission ${result.admissionId}`)
      onClose(); onConverted()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Convert Lead — {lead.name}</DialogTitle><DialogDescription>Creates a new admission and marks the lead as converted.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label>Batch</Label>
            <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
              <SelectTrigger><SelectValue placeholder="No batch" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No batch yet</SelectItem>
                {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} — {b.course}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div><Label>Proposed Start Date</Label><Input type="date" value={form.proposedStartDate} onChange={(e) => setForm({ ...form, proposedStartDate: e.target.value })} /></div>
          <div><Label>Fee Quoted (₹)</Label><Input type="number" value={form.feeQuoted} onChange={(e) => setForm({ ...form, feeQuoted: e.target.value })} /></div>
          <div><Label>Scholarship %</Label><Input type="number" value={form.scholarshipPercent} onChange={(e) => setForm({ ...form, scholarshipPercent: e.target.value })} /></div>
          <div><Label>Final Fee (₹)</Label><Input type="number" value={form.finalFee} onChange={(e) => setForm({ ...form, finalFee: e.target.value })} /></div>
        </div>
        <DialogFooter><Button onClick={handleConvert}>Convert</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Admissions panel ─────────────────────────────────────────────────────
function AdmissionsPanel() {
  const [admissions, setAdmissions] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [detail, setDetail] = useState<any | null>(null)
  const [form, setForm] = useState<any>({ leadId: "", branchId: "none", batchId: "none", proposedStartDate: "", feeQuoted: 50000, scholarshipPercent: 0, finalFee: 50000 })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/admissions?limit=100").then((r) => setAdmissions(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    try {
      await api.post("/api/v1/coaching/admissions", {
        leadId: form.leadId || null,
        branchId: form.branchId === "none" ? null : form.branchId,
        batchId: form.batchId === "none" ? null : form.batchId,
        proposedStartDate: form.proposedStartDate,
        feeQuoted: Number(form.feeQuoted),
        scholarshipPercent: Number(form.scholarshipPercent) || 0,
        finalFee: Number(form.finalFee),
      })
      toast.success("Admission created")
      setCreateOpen(false)
      setForm({ leadId: "", branchId: "none", batchId: "none", proposedStartDate: "", feeQuoted: 50000, scholarshipPercent: 0, finalFee: 50000 })
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const handleAdvance = async (a: any, newStatus: string) => {
    try {
      await api.patch(`/api/v1/coaching/admissions/${a.id}`, { status: newStatus })
      toast.success(`Advanced to ${newStatus}`)
      load()
      if (detail?.id === a.id) {
        const r = await api.get<{ admission: any }>(`/api/v1/coaching/admissions/${a.id}`)
        setDetail(r.admission)
      }
    } catch (e: any) { toast.error(e.message) }
  }

  const handleEnroll = async (a: any) => {
    try {
      const r = await api.post<{ student: any }>(`/api/v1/coaching/admissions/${a.id}/enroll`, {})
      toast.success(`Enrolled → student ${r.student?.name}`)
      load()
      setDetail(null)
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Admissions ({admissions.length})</h3>
        <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> New Admission</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : admissions.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No admissions yet.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {admissions.map((a) => (
            <Card key={a.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold">{a.lead?.name || "Direct Admission"}</p>
                    <p className="text-xs text-muted-foreground">{a.lead?.phone || "—"}</p>
                  </div>
                  <Badge className={a.status === "enrolled" ? "bg-emerald-100 text-emerald-700" : a.status === "cancelled" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}>{a.status}</Badge>
                </div>
                <p className="text-sm">₹{a.finalFee} {a.scholarshipPercent ? `(${a.scholarshipPercent}% scholarship)` : ""}</p>
                <p className="text-xs text-muted-foreground">Start: {a.proposedStartDate?.slice(0, 10)}</p>
                <Button size="sm" variant="outline" onClick={async () => { try { const r = await api.get<{ admission: any }>(`/api/v1/coaching/admissions/${a.id}`); setDetail(r.admission) } catch (e: any) { toast.error(e.message) } }}>
                  <Eye className="w-4 h-4 mr-1" /> Detail
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>New Admission</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Lead ID (optional)</Label><Input value={form.leadId} onChange={(e) => setForm({ ...form, leadId: e.target.value })} placeholder="cuid of an existing lead" /></div>
            <div><Label>Proposed Start Date</Label><Input type="date" value={form.proposedStartDate} onChange={(e) => setForm({ ...form, proposedStartDate: e.target.value })} /></div>
            <div><Label>Fee Quoted (₹)</Label><Input type="number" value={form.feeQuoted} onChange={(e) => setForm({ ...form, feeQuoted: e.target.value })} /></div>
            <div><Label>Scholarship %</Label><Input type="number" value={form.scholarshipPercent} onChange={(e) => setForm({ ...form, scholarshipPercent: e.target.value })} /></div>
            <div><Label>Final Fee (₹)</Label><Input type="number" value={form.finalFee} onChange={(e) => setForm({ ...form, finalFee: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      {detail && (
        <AdmissionDetailDialog
          admission={detail}
          onClose={() => setDetail(null)}
          onAdvance={handleAdvance}
          onEnroll={handleEnroll}
        />
      )}
    </div>
  )
}

function AdmissionDetailDialog({ admission, onClose, onAdvance, onEnroll }: {
  admission: any; onClose: () => void; onAdvance: (a: any, s: string) => void; onEnroll: (a: any) => void
}) {
  const statusOrder = ["initiated", "documents_pending", "fee_pending", "enrolled"]
  const currentIdx = statusOrder.indexOf(admission.status)
  const nextStatus = currentIdx >= 0 && currentIdx < 3 ? statusOrder[currentIdx + 1] : null

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Admission — {admission.lead?.name || "Direct"}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <div><span className="text-muted-foreground">Status:</span> <Badge>{admission.status}</Badge></div>
            <div><span className="text-muted-foreground">Final Fee:</span> ₹{admission.finalFee}</div>
            <div><span className="text-muted-foreground">Quoted:</span> ₹{admission.feeQuoted}</div>
            <div><span className="text-muted-foreground">Scholarship:</span> {admission.scholarshipPercent}%</div>
            <div><span className="text-muted-foreground">Start:</span> {admission.proposedStartDate?.slice(0, 10)}</div>
            <div><span className="text-muted-foreground">Batch:</span> {admission.batch?.name || "—"}</div>
          </div>
          {admission.documentsParsed && admission.documentsParsed.length > 0 && (
            <div>
              <span className="text-muted-foreground">Documents:</span>
              <pre className="text-xs mt-1 p-2 bg-muted/30 rounded">{JSON.stringify(admission.documentsParsed, null, 2)}</pre>
            </div>
          )}
          {admission.transferHistoryParsed && admission.transferHistoryParsed.length > 0 && (
            <div>
              <span className="text-muted-foreground">Transfer History:</span>
              <pre className="text-xs mt-1 p-2 bg-muted/30 rounded">{JSON.stringify(admission.transferHistoryParsed, null, 2)}</pre>
            </div>
          )}
          <div className="flex gap-2 pt-2">
            {nextStatus && admission.status !== "fee_pending" && (
              <Button onClick={() => onAdvance(admission, nextStatus)}><TrendingUp className="w-4 h-4 mr-1" /> Advance → {nextStatus}</Button>
            )}
            {admission.status === "fee_pending" && (
              <Button onClick={() => onEnroll(admission)}><GraduationCap className="w-4 h-4 mr-1" /> Enroll</Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
