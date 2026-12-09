"use client"

// src/components/dashboard/tabs/coach-faculty-tab.tsx
//
// Phase 2 — Coaching ERP Operations Core
// Sub-tabs: Faculty | Payroll | Leaves | Substitutions

import { useEffect, useState } from "react"
import {
  Users, IndianRupee, CalendarOff, RefreshCw, Plus, Pencil, Eye, Check, X,
  Loader2, UserCheck, Wallet, Clock,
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

const EMPLOYMENT_TYPES = ["full_time", "part_time", "per_class", "visiting"]
const PAYOUT_TYPES = ["monthly_salary", "per_class", "per_batch", "per_student"]
const LEAVE_TYPES = ["casual", "sick", "earned", "unpaid", "sabbatical"]
const SUB_STATUS_COLORS: Record<string, string> = {
  scheduled: "bg-blue-100 text-blue-700",
  completed: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-red-100 text-red-700",
}

export function CoachFacultyTab() {
  return (
    <Tabs defaultValue="faculty" className="w-full">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="faculty"><Users className="w-4 h-4 mr-2" /> Faculty</TabsTrigger>
        <TabsTrigger value="payroll"><IndianRupee className="w-4 h-4 mr-2" /> Payroll</TabsTrigger>
        <TabsTrigger value="leaves"><CalendarOff className="w-4 h-4 mr-2" /> Leaves</TabsTrigger>
        <TabsTrigger value="substitutions"><RefreshCw className="w-4 h-4 mr-2" /> Substitutions</TabsTrigger>
      </TabsList>
      <TabsContent value="faculty" className="mt-4"><FacultyPanel /></TabsContent>
      <TabsContent value="payroll" className="mt-4"><PayrollPanel /></TabsContent>
      <TabsContent value="leaves" className="mt-4"><LeavesPanel /></TabsContent>
      <TabsContent value="substitutions" className="mt-4"><SubstitutionsPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Faculty panel ────────────────────────────────────────────────────────
function FacultyPanel() {
  const [faculties, setFaculties] = useState<any[]>([])
  const [branches, setBranches] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [detail, setDetail] = useState<any | null>(null)
  const [form, setForm] = useState<any>({
    name: "", phone: "", email: "", subjects: "", branchId: "all",
    employmentType: "full_time", payoutType: "monthly_salary", payoutAmount: 0,
  })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/faculties?limit=100").then((r) => setFaculties(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  const loadBranches = () => {
    api.get<{ rows: any[] }>("/api/v1/coaching/branches?limit=100").then((r) => setBranches(r.rows || [])).catch(() => {})
  }
  useEffect(() => { load(); loadBranches() }, [])

  const handleCreate = async () => {
    try {
      const subjects = form.subjects.split(",").map((s: string) => s.trim()).filter(Boolean)
      await api.post("/api/v1/coaching/faculties", {
        name: form.name, phone: form.phone, email: form.email || null,
        subjects, branchId: form.branchId === "all" ? null : form.branchId,
        employmentType: form.employmentType, payoutType: form.payoutType,
        payoutAmount: Number(form.payoutAmount) || 0,
      })
      toast.success("Faculty created")
      setCreateOpen(false)
      setForm({ name: "", phone: "", email: "", subjects: "", branchId: "all", employmentType: "full_time", payoutType: "monthly_salary", payoutAmount: 0 })
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const handleDeactivate = async (f: any) => {
    if (!confirm(`Deactivate faculty "${f.name}"? This sets isActive=false + exitDate=now.`)) return
    try {
      await api.delete(`/api/v1/coaching/faculties/${f.id}`)
      toast.success("Faculty deactivated")
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Faculty ({faculties.length})</h3>
        <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Add Faculty</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : faculties.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No faculty yet. Click "Add Faculty" to create one.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {faculties.map((f) => {
            const subjects = (() => { try { return JSON.parse(f.subjectsJson || "[]") } catch { return [] } })()
            return (
              <Card key={f.id}>
                <CardContent className="p-4 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-semibold">{f.name}</p>
                      <p className="text-sm text-muted-foreground">{f.phone}</p>
                    </div>
                    {f.isActive ? <Badge className="bg-green-100 text-green-700">Active</Badge> : <Badge className="bg-red-100 text-red-700">Inactive</Badge>}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {subjects.map((s: string, i: number) => <Badge key={i} variant="outline" className="text-xs">{s}</Badge>)}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    <span>{f.employmentType}</span> • <span>{f.payoutType}</span> • <span>₹{f.payoutAmount}</span>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <Button size="sm" variant="outline" onClick={async () => { try { const r = await api.get<{ faculty: any }>(`/api/v1/coaching/faculties/${f.id}`); setDetail(r.faculty) } catch (e: any) { toast.error(e.message) } }}>
                      <Eye className="w-4 h-4 mr-1" /> Detail
                    </Button>
                    {f.isActive && (
                      <Button size="sm" variant="outline" onClick={() => handleDeactivate(f)}>
                        <X className="w-4 h-4 mr-1" /> Deactivate
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add Faculty</DialogTitle><DialogDescription>Create a new faculty member.</DialogDescription></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div><Label>Phone *</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div className="col-span-2"><Label>Email</Label><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="col-span-2"><Label>Subjects (comma-separated)</Label><Input placeholder="Physics, Chemistry" value={form.subjects} onChange={(e) => setForm({ ...form, subjects: e.target.value })} /></div>
            <div><Label>Branch</Label><Select value={form.branchId} onValueChange={(v) => setForm({ ...form, branchId: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All / No branch</SelectItem>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
            </Select></div>
            <div><Label>Employment Type</Label><Select value={form.employmentType} onValueChange={(v) => setForm({ ...form, employmentType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{EMPLOYMENT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select></div>
            <div><Label>Payout Type</Label><Select value={form.payoutType} onValueChange={(v) => setForm({ ...form, payoutType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{PAYOUT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select></div>
            <div><Label>Payout Amount (₹)</Label><Input type="number" value={form.payoutAmount} onChange={(e) => setForm({ ...form, payoutAmount: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{detail?.name}</DialogTitle></DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div><span className="text-muted-foreground">Phone:</span> {detail.phone}</div>
                <div><span className="text-muted-foreground">Email:</span> {detail.email || "—"}</div>
                <div><span className="text-muted-foreground">Employment:</span> {detail.employmentType}</div>
                <div><span className="text-muted-foreground">Payout:</span> {detail.payoutType} (₹{detail.payoutAmount})</div>
                <div><span className="text-muted-foreground">Rating:</span> {detail.rating || 0}</div>
                <div><span className="text-muted-foreground">Classes Taken:</span> {detail.classesTaken || 0}</div>
              </div>
              <div>
                <span className="text-muted-foreground">Subjects:</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(detail.subjectsParsed || []).map((s: string, i: number) => <Badge key={i} variant="outline" className="text-xs">{s}</Badge>)}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── Payroll panel ────────────────────────────────────────────────────────
function PayrollPanel() {
  const [payrolls, setPayrolls] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [payPeriod, setPayPeriod] = useState(new Date().toISOString().slice(0, 7))

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>(`/api/v1/coaching/payroll?payPeriod=${payPeriod}&limit=100`).then((r) => setPayrolls(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [payPeriod])

  const handleGenerate = async () => {
    try {
      const r = await api.post<{ generated: number }>("/api/v1/coaching/payroll/generate", { payPeriod })
      toast.success(`Generated ${r.generated} payrolls for ${payPeriod}`)
      load()
    } catch (e: any) { toast.error(e.message) }
  }
  const handleApprove = async (p: any) => {
    try { await api.post(`/api/v1/coaching/payroll/${p.id}/approve`, {}); toast.success("Payroll approved"); load() } catch (e: any) { toast.error(e.message) }
  }
  const handlePay = async (p: any) => {
    try {
      const r = await api.post<{ txnId: string }>(`/api/v1/coaching/payroll/${p.id}/pay`, {})
      toast.success(`Paid via Razorpay X (txn: ${r.txnId})`)
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Label>Pay Period:</Label>
          <Input type="month" value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} className="w-40" />
          <Button onClick={handleGenerate}><Wallet className="w-4 h-4 mr-2" /> Generate</Button>
        </div>
        <h3 className="text-lg font-semibold">{payrolls.length} payrolls</h3>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : payrolls.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No payrolls for {payPeriod}. Click "Generate" to create.</CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>
                    <th className="text-left p-3">Faculty</th>
                    <th className="text-left p-3">Period</th>
                    <th className="text-left p-3">Type</th>
                    <th className="text-right p-3">Classes</th>
                    <th className="text-right p-3">Total</th>
                    <th className="text-right p-3">Net</th>
                    <th className="text-center p-3">Status</th>
                    <th className="text-right p-3">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {payrolls.map((p) => (
                    <tr key={p.id} className="border-t">
                      <td className="p-3">{p.faculty?.name || "—"}</td>
                      <td className="p-3">{p.payPeriod}</td>
                      <td className="p-3">{p.payoutType}</td>
                      <td className="text-right p-3">{p.classesCount}</td>
                      <td className="text-right p-3">₹{p.totalPayout}</td>
                      <td className="text-right p-3 font-semibold">₹{p.netPayout}</td>
                      <td className="text-center p-3">
                        <Badge className={p.status === "paid" ? "bg-green-100 text-green-700" : p.status === "approved" ? "bg-amber-100 text-amber-700" : "bg-gray-100 text-gray-700"}>{p.status}</Badge>
                      </td>
                      <td className="text-right p-3">
                        {p.status === "draft" && <Button size="sm" variant="outline" onClick={() => handleApprove(p)}><Check className="w-4 h-4 mr-1" /> Approve</Button>}
                        {p.status === "approved" && <Button size="sm" variant="outline" onClick={() => handlePay(p)}><Wallet className="w-4 h-4 mr-1" /> Pay</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── Leaves panel ─────────────────────────────────────────────────────────
function LeavesPanel() {
  const [leaves, setLeaves] = useState<any[]>([])
  const [faculties, setFaculties] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [approveOpen, setApproveOpen] = useState<any | null>(null)
  const [form, setForm] = useState<any>({ facultyId: "", leaveType: "casual", fromDate: "", toDate: "", reason: "" })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/leaves?limit=100").then((r) => setLeaves(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => {
    load()
    api.get<{ rows: any[] }>("/api/v1/coaching/faculties?limit=100").then((r) => setFaculties(r.rows || [])).catch(() => {})
  }, [])

  const handleCreate = async () => {
    try {
      await api.post("/api/v1/coaching/leaves", form)
      toast.success("Leave request submitted")
      setCreateOpen(false)
      setForm({ facultyId: "", leaveType: "casual", fromDate: "", toDate: "", reason: "" })
      load()
    } catch (e: any) { toast.error(e.message) }
  }
  const handleApprove = async (substituteFacultyId?: string) => {
    try {
      await api.post(`/api/v1/coaching/leaves/${approveOpen.id}/approve`, { substituteFacultyId })
      toast.success("Leave approved")
      setApproveOpen(null)
      load()
    } catch (e: any) { toast.error(e.message) }
  }
  const handleReject = async (l: any) => {
    try { await api.post(`/api/v1/coaching/leaves/${l.id}/reject`, {}); toast.success("Leave rejected"); load() } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Leave Requests ({leaves.length})</h3>
        <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Request Leave</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : leaves.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No leave requests.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {leaves.map((l) => (
            <Card key={l.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold">{l.faculty?.name || "—"}</p>
                    <p className="text-xs text-muted-foreground">{l.leaveType} • {l.fromDate?.slice(0, 10)} → {l.toDate?.slice(0, 10)}</p>
                  </div>
                  <Badge className={l.status === "approved" ? "bg-green-100 text-green-700" : l.status === "rejected" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}>{l.status}</Badge>
                </div>
                {l.reason && <p className="text-sm text-muted-foreground">{l.reason}</p>}
                {l.status === "pending" && (
                  <div className="flex gap-2 pt-2">
                    <Button size="sm" onClick={() => setApproveOpen(l)}><Check className="w-4 h-4 mr-1" /> Approve</Button>
                    <Button size="sm" variant="outline" onClick={() => handleReject(l)}><X className="w-4 h-4 mr-1" /> Reject</Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Request Leave</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Faculty *</Label>
              <Select value={form.facultyId} onValueChange={(v) => setForm({ ...form, facultyId: v })}>
                <SelectTrigger><SelectValue placeholder="Select faculty" /></SelectTrigger>
                <SelectContent>{faculties.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Leave Type</Label>
              <Select value={form.leaveType} onValueChange={(v) => setForm({ ...form, leaveType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{LEAVE_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div></div>
            <div><Label>From Date</Label><Input type="date" value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} /></div>
            <div><Label>To Date</Label><Input type="date" value={form.toDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} /></div>
            <div className="col-span-2"><Label>Reason</Label><Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Submit</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Approve dialog */}
      <Dialog open={!!approveOpen} onOpenChange={(o) => !o && setApproveOpen(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Approve Leave</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <p className="text-sm">Optionally assign a substitute faculty for this leave (creates placeholder substitutions).</p>
            <SubstituteFacultySelector faculties={faculties} onApprove={handleApprove} />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SubstituteFacultySelector({ faculties, onApprove }: { faculties: any[]; onApprove: (id?: string) => void }) {
  const [subId, setSubId] = useState("none")
  return (
    <>
      <Select value={subId} onValueChange={setSubId}>
        <SelectTrigger><SelectValue placeholder="No substitute" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No substitute</SelectItem>
          {faculties.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button className="w-full" onClick={() => onApprove(subId === "none" ? undefined : subId)}>Approve</Button>
    </>
  )
}

// ─── Substitutions panel ──────────────────────────────────────────────────
function SubstitutionsPanel() {
  const [subs, setSubs] = useState<any[]>([])
  const [faculties, setFaculties] = useState<any[]>([])
  const [batches, setBatches] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ originalFacultyId: "", substituteFacultyId: "", batchId: "", subject: "", date: "", reason: "" })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/substitutions?limit=100").then((r) => setSubs(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => {
    load()
    api.get<{ rows: any[] }>("/api/v1/coaching/faculties?limit=100").then((r) => setFaculties(r.rows || [])).catch(() => {})
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])

  const handleCreate = async () => {
    try {
      await api.post("/api/v1/coaching/substitutions", form)
      toast.success("Substitution scheduled")
      setCreateOpen(false)
      setForm({ originalFacultyId: "", substituteFacultyId: "", batchId: "", subject: "", date: "", reason: "" })
      load()
    } catch (e: any) { toast.error(e.message) }
  }
  const handleComplete = async (s: any) => {
    try {
      await api.post(`/api/v1/coaching/substitutions/${s.id}/complete`, {})
      toast.success("Substitution completed — class log created for substitute")
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Substitutions ({subs.length})</h3>
        <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Add Substitution</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : subs.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No substitutions scheduled.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {subs.map((s) => (
            <Card key={s.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold">{s.batch?.name || "—"}</p>
                    <p className="text-xs text-muted-foreground">{s.originalFaculty?.name} → {s.substituteFaculty?.name}</p>
                  </div>
                  <Badge className={SUB_STATUS_COLORS[s.status] || "bg-gray-100 text-gray-700"}>{s.status}</Badge>
                </div>
                <p className="text-sm"><span className="text-muted-foreground">Subject:</span> {s.subject}</p>
                <p className="text-sm"><span className="text-muted-foreground">Date:</span> {s.date?.slice(0, 10)}</p>
                {s.reason && <p className="text-sm text-muted-foreground">{s.reason}</p>}
                {s.status === "scheduled" && (
                  <Button size="sm" onClick={() => handleComplete(s)}><UserCheck className="w-4 h-4 mr-1" /> Complete</Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Add Substitution</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div><Label>Original Faculty *</Label>
              <Select value={form.originalFacultyId} onValueChange={(v) => setForm({ ...form, originalFacultyId: v })}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>{faculties.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Substitute Faculty *</Label>
              <Select value={form.substituteFacultyId} onValueChange={(v) => setForm({ ...form, substituteFacultyId: v })}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>{faculties.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="col-span-2"><Label>Batch *</Label>
              <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
                <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                <SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} — {b.course}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Subject</Label><Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></div>
            <div><Label>Date</Label><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
            <div className="col-span-2"><Label>Reason</Label><Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
