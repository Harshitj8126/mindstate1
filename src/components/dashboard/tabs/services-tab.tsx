"use client"

// src/components/dashboard/tabs/services-tab.tsx
//
// Services Vertical — Dashboard Tab for home service businesses
// (AC repair, maid, plumbing, electrical, cleaning, pest control, etc.)
//
// Shows:
//   - Overview: pending jobs, today's schedule, revenue, active technicians
//   - Job list: all service jobs with status tracking
//   - Quick add: create a new service job

import { useEffect, useState, useCallback } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Wrench, Clock, CheckCircle2, AlertCircle, Phone, MapPin, Plus, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"

interface ServiceJob {
  id: string
  jobNumber: string | null
  customerName: string
  customerPhone: string
  customerAddress: string | null
  serviceType: string
  serviceDescription: string | null
  scheduledDate: string | null
  assignedTechnician: string | null
  status: string
  priority: string
  estimatedCost: number
  actualCost: number
  paymentStatus: string
  notes: string | null
  createdAt: string
}

const SERVICE_TYPES = [
  { id: "ac_repair", label: "AC Repair / Service" },
  { id: "plumbing", label: "Plumbing" },
  { id: "electrical", label: "Electrical" },
  { id: "cleaning", label: "Deep Cleaning" },
  { id: "maid", label: "Maid Service" },
  { id: "pest_control", label: "Pest Control" },
  { id: "appliance_repair", label: "Appliance Repair" },
  { id: "carpentry", label: "Carpentry" },
  { id: "painting", label: "Painting" },
  { id: "other", label: "Other" },
]

const STATUS_COLORS: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700",
  assigned: "bg-blue-100 text-blue-700",
  in_progress: "bg-violet-100 text-violet-700",
  completed: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-red-100 text-red-700",
}

export function ServicesTab({ me, onRefresh }: { me: any; onRefresh?: () => void }) {
  const [jobs, setJobs] = useState<ServiceJob[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [filter, setFilter] = useState<string>("all")

  const fetchJobs = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/v1/services/jobs")
      if (res.ok) {
        const data = await res.json()
        setJobs(data.jobs || [])
      }
    } catch {}
    setLoading(false)
  }, [])

  useEffect(() => { fetchJobs() }, [fetchJobs])

  const filtered = filter === "all" ? jobs : jobs.filter((j) => j.status === filter)
  const pending = jobs.filter((j) => j.status === "pending").length
  const inProgress = jobs.filter((j) => j.status === "in_progress").length
  const completed = jobs.filter((j) => j.status === "completed").length
  const totalRevenue = jobs.filter((j) => j.status === "completed").reduce((s, j) => s + j.actualCost, 0)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Wrench className="w-5 h-5 text-brand" />
            Service Jobs
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Manage your service jobs — AC repair, plumbing, cleaning, and more.
          </p>
        </div>
        <Button onClick={() => setShowAdd(!showAdd)} size="sm">
          <Plus className="w-4 h-4 mr-1" />
          New Job
        </Button>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="border-amber-200 bg-amber-50/40 dark:bg-amber-950/20">
          <CardContent className="p-3">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
              <Clock className="w-3 h-3" /> Pending
            </div>
            <div className="text-xl font-semibold mt-0.5">{pending}</div>
          </CardContent>
        </Card>
        <Card className="border-violet-200 bg-violet-50/40 dark:bg-violet-950/20">
          <CardContent className="p-3">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">In Progress</div>
            <div className="text-xl font-semibold mt-0.5">{inProgress}</div>
          </CardContent>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/40 dark:bg-emerald-950/20">
          <CardContent className="p-3">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> Completed
            </div>
            <div className="text-xl font-semibold mt-0.5">{completed}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Revenue</div>
            <div className="text-xl font-semibold mt-0.5">₹{totalRevenue.toLocaleString("en-IN")}</div>
          </CardContent>
        </Card>
      </div>

      {/* Add job form */}
      {showAdd && <AddJobForm onCreated={() => { fetchJobs(); setShowAdd(false) }} />}

      {/* Filter */}
      <div className="flex gap-2 flex-wrap">
        {["all", "pending", "assigned", "in_progress", "completed", "cancelled"].map((s) => (
          <Button
            key={s}
            variant={filter === s ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(s)}
            className="text-xs capitalize"
          >
            {s.replace("_", " ")}
          </Button>
        ))}
      </div>

      {/* Job list */}
      {loading ? (
        <div className="text-sm text-muted-foreground py-8 text-center">Loading...</div>
      ) : filtered.length === 0 ? (
        <div className="text-sm text-muted-foreground py-8 text-center">
          No jobs found. Click "New Job" to create one.
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((job) => (
            <Card key={job.id} className="overflow-hidden">
              <CardContent className="p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{job.customerName}</span>
                      <span className={cn("text-xs px-2 py-0.5 rounded-full", STATUS_COLORS[job.status] || "bg-muted")}>
                        {job.status.replace("_", " ")}
                      </span>
                      <span className="text-xs text-muted-foreground capitalize">{job.serviceType.replace("_", " ")}</span>
                    </div>
                    {job.serviceDescription && (
                      <div className="text-sm text-muted-foreground">{job.serviceDescription}</div>
                    )}
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{job.customerPhone}</span>
                      {job.customerAddress && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{job.customerAddress}</span>}
                      {job.assignedTechnician && <span>🔧 {job.assignedTechnician}</span>}
                      {job.scheduledDate && <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{new Date(job.scheduledDate).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>}
                    </div>
                  </div>
                  <div className="text-right space-y-1">
                    {job.estimatedCost > 0 && <div className="text-sm font-medium">₹{job.estimatedCost.toLocaleString("en-IN")}</div>}
                    <JobStatusButtons jobId={job.id} currentStatus={job.status} onUpdated={fetchJobs} />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Job status update buttons ────────────────────────────────────────────

function JobStatusButtons({ jobId, currentStatus, onUpdated }: { jobId: string; currentStatus: string; onUpdated: () => void }) {
  const [updating, setUpdating] = useState(false)

  async function updateStatus(newStatus: string) {
    setUpdating(true)
    try {
      await fetch(`/api/v1/services/jobs/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      })
      onUpdated()
    } catch {}
    setUpdating(false)
  }

  if (updating) return <Loader2 className="w-4 h-4 animate-spin" />

  const transitions: Record<string, { label: string; status: string; variant: string }[]> = {
    pending: [{ label: "Assign", status: "assigned", variant: "outline" }],
    assigned: [{ label: "Start", status: "in_progress", variant: "default" }],
    in_progress: [{ label: "Complete", status: "completed", variant: "default" }],
    completed: [],
    cancelled: [],
  }

  return (
    <div className="flex gap-1">
      {(transitions[currentStatus] || []).map((t) => (
        <Button key={t.status} size="sm" variant={t.variant as any} className="text-xs h-7" onClick={() => updateStatus(t.status)}>
          {t.label}
        </Button>
      ))}
      {currentStatus !== "completed" && currentStatus !== "cancelled" && (
        <Button size="sm" variant="ghost" className="text-xs h-7 text-red-500" onClick={() => updateStatus("cancelled")}>
          Cancel
        </Button>
      )}
    </div>
  )
}

// ─── Add Job Form ──────────────────────────────────────────────────────────

function AddJobForm({ onCreated }: { onCreated: () => void }) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    customerName: "",
    customerPhone: "",
    customerAddress: "",
    serviceType: "ac_repair",
    serviceDescription: "",
    scheduledDate: "",
    priority: "normal",
    estimatedCost: "",
  })

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      await fetch("/api/v1/services/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          estimatedCost: parseFloat(form.estimatedCost) || 0,
          scheduledDate: form.scheduledDate ? new Date(form.scheduledDate).toISOString() : null,
        }),
      })
      onCreated()
    } catch {}
    setSaving(false)
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">New Service Job</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Customer Name</Label>
              <Input required value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Phone</Label>
              <Input required value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} />
            </div>
          </div>
          <div>
            <Label className="text-xs">Address</Label>
            <Input value={form.customerAddress} onChange={(e) => setForm({ ...form, customerAddress: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Service Type</Label>
              <Select value={form.serviceType} onValueChange={(v) => setForm({ ...form, serviceType: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SERVICE_TYPES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Priority</Label>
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
          </div>
          <div>
            <Label className="text-xs">Description</Label>
            <Input value={form.serviceDescription} onChange={(e) => setForm({ ...form, serviceDescription: e.target.value })} placeholder="e.g. AC not cooling, needs gas refill" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Scheduled Date</Label>
              <Input type="datetime-local" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} />
            </div>
            <div>
              <Label className="text-xs">Estimated Cost (₹)</Label>
              <Input type="number" value={form.estimatedCost} onChange={(e) => setForm({ ...form, estimatedCost: e.target.value })} />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Create Job"}</Button>
            <Button type="button" variant="ghost" onClick={() => {}}>Cancel</Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
