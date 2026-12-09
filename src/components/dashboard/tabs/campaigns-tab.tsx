"use client"

import { useEffect, useState, useCallback } from "react"
import {
  Send, Plus, Sparkles, Check, X, Eye, Clock, Users, MessageSquare,
  Play, Trash2, UserPlus, Bot, AlertCircle, CheckCircle2, XCircle,
  Loader2, Mail, Phone, ChevronRight, Calendar, ListOrdered,
  Megaphone, ArrowRight, Pause, PlayCircle, FileText, Repeat,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Types ──────────────────────────────────────────────────────────────────
interface CampaignStep {
  stepNumber: number
  delayHours: number
  messageTemplate: string
  channel: "whatsapp" | "sms" | "widget"
  condition?: "previous_read" | "previous_replied"
}

interface Campaign {
  id: string
  name: string
  description: string | null
  steps: CampaignStep[]
  status: string
  createdAt: string
  updatedAt: string
  enrollmentCount: number
  activeCount: number
  completedCount: number
  droppedCount: number
}

interface Enrollment {
  id: string
  campaignSequenceId: string
  customerId: string | null
  customerPhone: string
  customerName: string | null
  currentStep: number
  status: string
  enrolledAt: string
  lastStepAt: string | null
}

interface CampaignStats {
  campaignSequenceId: string
  name: string
  description: string | null
  status: string
  stepCount: number
  totalEnrolled: number
  active: number
  completed: number
  dropped: number
  cancelled: number
  optedOut: number
  failed: number
  stepDistribution: Array<{ stepNumber: number; count: number }>
  sentCount: number
  readCount: number
  replyCount: number
  openRate: number
  replyRate: number
}

interface Template {
  id: string
  industry: string
  name: string
  description: string
  steps: CampaignStep[]
  recommendedFor?: string[]
}

interface Customer {
  id: string
  name: string | null
  phone: string | null
  segment: string
  isOptedIn: boolean
}

// ─── Status meta ────────────────────────────────────────────────────────────
const STATUS_META: Record<string, { label: string; color: string }> = {
  draft: { label: "Draft", color: "bg-gray-200 text-gray-700" },
  active: { label: "Active", color: "bg-green-100 text-green-700" },
  paused: { label: "Paused", color: "bg-amber-100 text-amber-700" },
  completed: { label: "Completed", color: "bg-blue-100 text-blue-700" },
  archived: { label: "Archived", color: "bg-gray-100 text-gray-500" },
}

const ENROLLMENT_STATUS_META: Record<string, { label: string; color: string }> = {
  active: { label: "Active", color: "bg-green-100 text-green-700" },
  completed: { label: "Completed", color: "bg-blue-100 text-blue-700" },
  opted_out: { label: "Opted Out", color: "bg-amber-100 text-amber-700" },
  failed: { label: "Failed", color: "bg-red-100 text-red-700" },
  cancelled: { label: "Cancelled", color: "bg-gray-100 text-gray-500" },
  dropped: { label: "Dropped", color: "bg-gray-100 text-gray-500" },
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function formatDelay(hours: number): string {
  if (hours === 0) return "Immediately"
  if (hours < 24) return `${hours}h after enrollment`
  const days = hours / 24
  if (days === Math.floor(days)) return `Day ${days} (after ${days}d)`
  return `${hours}h after enrollment`
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso)
  const diff = Date.now() - date.getTime()
  const days = Math.floor(diff / 86400000)
  if (days === 0) return "Today"
  if (days === 1) return "Yesterday"
  if (days < 7) return `${days} days ago`
  if (days < 30) return `${Math.floor(days / 7)}w ago`
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })
}

// ─── Main Tab ──────────────────────────────────────────────────────────────────
export function CampaignsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string>("all")
  const [detailId, setDetailId] = useState<string | null>(null)
  const [processing, setProcessing] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ campaigns: Campaign[]; templates: Template[] }>("/api/v1/campaigns?limit=100").then((d) => {
      setCampaigns(d.campaigns || [])
      setTemplates(d.templates || [])
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = filter === "all"
    ? campaigns
    : campaigns.filter((c) => c.status === filter)

  const stats = {
    total: campaigns.length,
    active: campaigns.filter((c) => c.status === "active").length,
    draft: campaigns.filter((c) => c.status === "draft").length,
    totalEnrollments: campaigns.reduce((s, c) => s + (c.enrollmentCount || 0), 0),
    activeEnrollments: campaigns.reduce((s, c) => s + (c.activeCount || 0), 0),
    completedEnrollments: campaigns.reduce((s, c) => s + (c.completedCount || 0), 0),
  }

  const handleProcess = async () => {
    setProcessing(true)
    try {
      const res = await api.post<{ result: any }>("/api/v1/campaigns/process", {})
      const r = res.result
      toast.success(`Processed ${r.checked} enrollments — ${r.sent} sent, ${r.completed} completed, ${r.skipped} pending`)
      load()
      onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setProcessing(false)
    }
  }

  const handleActivate = async (id: string) => {
    try {
      await api.patch(`/api/v1/campaigns/${id}`, { status: "active" })
      toast.success("Campaign activated — enrollments will start firing on schedule")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const handlePause = async (id: string) => {
    try {
      await api.patch(`/api/v1/campaigns/${id}`, { status: "paused" })
      toast.success("Campaign paused")
      load()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this campaign and all its enrollments? This cannot be undone.")) return
    try {
      await api.delete(`/api/v1/campaigns/${id}`)
      toast.success("Campaign deleted")
      load()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">WhatsApp Campaign Sequences</div>
              <div className="text-sm text-muted-foreground">Multi-step drip campaigns with delay + condition per step. Clone a template or build your own.</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handleProcess} disabled={processing} size="sm">
              {processing ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Play className="w-3.5 h-3.5 mr-1" />}
              Process Steps
            </Button>
            <Button variant="outline" onClick={() => setShowTemplates(true)} size="sm">
              <Sparkles className="w-3.5 h-3.5 mr-1" /> Templates
            </Button>
            <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm" onClick={() => setShowCreate(true)}>
              <Plus className="w-3.5 h-3.5 mr-1" /> New Campaign
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Campaigns" value={stats.total} icon={Megaphone} accent />
        <StatCard label="Active Campaigns" value={stats.active} icon={PlayCircle} />
        <StatCard label="Total Enrollments" value={stats.totalEnrollments} icon={Users} />
        <StatCard label="Completed Sequences" value={stats.completedEnrollments} icon={CheckCircle2} />
      </div>

      {/* Filter chips */}
      <div className="flex flex-wrap items-center gap-2">
        <FilterChip label="All" value="all" current={filter} onChange={setFilter} count={stats.total} />
        <FilterChip label="Active" value="active" current={filter} onChange={setFilter} count={stats.active} />
        <FilterChip label="Draft" value="draft" current={filter} onChange={setFilter} count={stats.draft} />
        <FilterChip label="Paused" value="paused" current={filter} onChange={setFilter} count={campaigns.filter((c) => c.status === "paused").length} />
        <FilterChip label="Completed" value="completed" current={filter} onChange={setFilter} count={campaigns.filter((c) => c.status === "completed").length} />
      </div>

      {/* Campaign list */}
      {loading ? (
        <div className="text-sm text-muted-foreground animate-pulse">Loading campaigns…</div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <Send className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <div className="font-medium text-sm">No campaigns yet</div>
            <div className="text-xs text-muted-foreground mt-1">
              Start with a pre-built template (e.g. <span className="font-medium">Welcome Series</span> for restaurants, <span className="font-medium">Refill Series</span> for medical stores) or build your own multi-step drip.
            </div>
            <Button className="mt-4" variant="outline" size="sm" onClick={() => setShowTemplates(true)}>
              <Sparkles className="w-3.5 h-3.5 mr-1" /> Browse Templates
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {filtered.map((c) => {
            const statusMeta = STATUS_META[c.status] || STATUS_META.draft
            const stepCount = c.steps?.length || 0
            return (
              <Card key={c.id} className="hover:shadow-sm transition-shadow">
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex items-center justify-center w-9 h-9 rounded-lg shrink-0 bg-brand/10 text-brand">
                      <ListOrdered className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3 mb-1">
                        <div className="min-w-0">
                          <div className="font-medium text-sm truncate">{c.name}</div>
                          <div className="text-xs text-muted-foreground line-clamp-2">{c.description || `Multi-step WhatsApp campaign with ${stepCount} step${stepCount === 1 ? "" : "s"}`}</div>
                        </div>
                        <Badge className={cn("text-[10px] shrink-0", statusMeta.color)}>
                          {statusMeta.label}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-3 flex-wrap text-[11px] text-muted-foreground mt-2">
                        <span className="flex items-center gap-1"><ListOrdered className="w-3 h-3" />{stepCount} step{stepCount === 1 ? "" : "s"}</span>
                        <span className="flex items-center gap-1"><Users className="w-3 h-3" />{c.enrollmentCount || 0} enrolled</span>
                        {c.activeCount > 0 && <span className="flex items-center gap-1 text-green-700"><CheckCircle2 className="w-3 h-3" />{c.activeCount} active</span>}
                        {c.completedCount > 0 && <span className="flex items-center gap-1 text-blue-700"><CheckCircle2 className="w-3 h-3" />{c.completedCount} done</span>}
                        {c.droppedCount > 0 && <span className="flex items-center gap-1 text-amber-700"><XCircle className="w-3 h-3" />{c.droppedCount} dropped</span>}
                        <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatRelativeDate(c.createdAt)}</span>
                      </div>
                      {/* Step preview */}
                      {stepCount > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {c.steps.slice(0, 5).map((s, i) => (
                            <span key={i} className="text-[10px] px-2 py-1 rounded-md bg-secondary/70 text-muted-foreground">
                              Step {s.stepNumber} · {formatDelay(s.delayHours)}
                            </span>
                          ))}
                          {stepCount > 5 && <span className="text-[10px] px-2 py-1 rounded-md bg-secondary/70 text-muted-foreground">+{stepCount - 5} more</span>}
                        </div>
                      )}
                      {/* Action buttons */}
                      <div className="flex items-center gap-2 mt-3 flex-wrap">
                        {c.status === "draft" && (
                          <Button size="sm" onClick={() => handleActivate(c.id)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                            <Play className="w-3.5 h-3.5 mr-1" /> Activate
                          </Button>
                        )}
                        {c.status === "active" && (
                          <Button size="sm" variant="outline" onClick={() => handlePause(c.id)}>
                            <Pause className="w-3.5 h-3.5 mr-1" /> Pause
                          </Button>
                        )}
                        {c.status === "paused" && (
                          <Button size="sm" onClick={() => handleActivate(c.id)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                            <Play className="w-3.5 h-3.5 mr-1" /> Resume
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setDetailId(c.id)}>
                          <Eye className="w-3.5 h-3.5 mr-1" /> Details & Enrollments
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handleDelete(c.id)} className="text-red-600 hover:text-red-700 hover:bg-red-50">
                          <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Create dialog */}
      <CreateCampaignDialog
        open={showCreate}
        onOpenChange={setShowCreate}
        onCreated={() => { load(); onRefresh() }}
      />

      {/* Templates dialog */}
      <TemplatesDialog
        open={showTemplates}
        onOpenChange={setShowTemplates}
        templates={templates}
        onCreated={() => { load(); onRefresh() }}
      />

      {/* Detail dialog */}
      <CampaignDetailDialog
        campaignId={detailId}
        onClose={() => setDetailId(null)}
        onRefresh={load}
      />
    </div>
  )
}

// ─── Filter Chip ────────────────────────────────────────────────────────────
function FilterChip({ label, value, current, onChange, count }: {
  label: string; value: string; current: string; onChange: (v: string) => void; count: number
}) {
  const active = current === value
  return (
    <button
      onClick={() => onChange(value)}
      className={cn(
        "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
        active ? "bg-brand text-brand-foreground border-brand" : "bg-background hover:bg-accent text-muted-foreground"
      )}
    >
      {label}
      <Badge variant="secondary" className={cn("text-[10px]", active && "bg-brand-foreground/20 text-brand-foreground")}>{count}</Badge>
    </button>
  )
}

// ─── Create Campaign Dialog ───────────────────────────────────────────────────
function CreateCampaignDialog({ open, onOpenChange, onCreated }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreated: () => void
}) {
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [steps, setSteps] = useState<CampaignStep[]>([
    { stepNumber: 1, delayHours: 0, messageTemplate: "", channel: "whatsapp" },
  ])
  const [status, setStatus] = useState<"draft" | "active">("draft")
  const [saving, setSaving] = useState(false)

  const reset = () => {
    setName(""); setDescription(""); setSteps([{ stepNumber: 1, delayHours: 0, messageTemplate: "", channel: "whatsapp" }]); setStatus("draft")
  }

  const addStep = () => {
    setSteps((prev) => [
      ...prev,
      {
        stepNumber: prev.length + 1,
        delayHours: prev.length === 0 ? 0 : 24,
        messageTemplate: "",
        channel: "whatsapp",
      },
    ])
  }

  const updateStep = (idx: number, patch: Partial<CampaignStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)))
  }

  const removeStep = (idx: number) => {
    setSteps((prev) => {
      const next = prev.filter((_, i) => i !== idx)
      return next.map((s, i) => ({ ...s, stepNumber: i + 1 }))
    })
  }

  const handleSave = async () => {
    if (!name.trim()) return toast.error("Campaign name is required")
    if (steps.length === 0) return toast.error("At least one step is required")
    if (steps.some((s) => !s.messageTemplate.trim())) return toast.error("Every step needs a message")
    setSaving(true)
    try {
      await api.post("/api/v1/campaigns", {
        name,
        description: description || undefined,
        steps,
        status,
      })
      toast.success(`Campaign "${name}" created${status === "active" ? " and activated" : " as draft"}`)
      reset()
      onOpenChange(false)
      onCreated()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset() }}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>New Campaign Sequence</DialogTitle>
          <DialogDescription>Build a multi-step WhatsApp drip campaign. Each step fires after `delayHours` from enrollment. Use conditions to gate later steps on previous engagement.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label htmlFor="c-name">Campaign name</Label>
            <Input id="c-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali 7-day drip" />
          </div>
          <div>
            <Label htmlFor="c-desc">Description (optional)</Label>
            <Input id="c-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Three WhatsApp messages over a week to convert new leads" />
          </div>

          {/* Step builder */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label>Steps ({steps.length})</Label>
              <Button variant="outline" size="sm" onClick={addStep}><Plus className="w-3.5 h-3.5 mr-1" /> Add Step</Button>
            </div>
            <div className="space-y-3">
              {steps.map((s, idx) => (
                <Card key={idx} className="border-dashed">
                  <CardContent className="p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <Badge className="bg-brand/10 text-brand border border-brand/30 text-[10px]">Step {s.stepNumber}</Badge>
                      {steps.length > 1 && (
                        <Button variant="ghost" size="sm" onClick={() => removeStep(idx)} className="text-red-600 h-7 px-2">
                          <X className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-xs">Delay (hours after enrollment)</Label>
                        <Input
                          type="number"
                          min={0}
                          value={s.delayHours}
                          onChange={(e) => updateStep(idx, { delayHours: Number(e.target.value) })}
                        />
                        <p className="text-[10px] text-muted-foreground mt-0.5">{formatDelay(s.delayHours)}</p>
                      </div>
                      <div>
                        <Label className="text-xs">Channel</Label>
                        <Select value={s.channel} onValueChange={(v: any) => updateStep(idx, { channel: v })}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="whatsapp">WhatsApp</SelectItem>
                            <SelectItem value="sms">SMS</SelectItem>
                            <SelectItem value="widget">Widget</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs">Message <span className="text-muted-foreground">(supports {"{name}"}, {"{business}"}, {"{city}"})</span></Label>
                      <Textarea
                        value={s.messageTemplate}
                        onChange={(e) => updateStep(idx, { messageTemplate: e.target.value })}
                        rows={3}
                        placeholder="Namaste {name}! Welcome to {business} in {city}..."
                      />
                    </div>
                    {idx > 0 && (
                      <div>
                        <Label className="text-xs">Condition (optional — only send if previous step was...)</Label>
                        <Select
                          value={s.condition || "none"}
                          onValueChange={(v: any) => updateStep(idx, { condition: v === "none" ? undefined : v })}
                        >
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">No condition (always send)</SelectItem>
                            <SelectItem value="previous_read">Read (delivered + opened)</SelectItem>
                            <SelectItem value="previous_replied">Replied (customer sent a reply)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>

          <div>
            <Label>Status</Label>
            <Select value={status} onValueChange={(v: any) => setStatus(v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">Draft (no messages sent yet)</SelectItem>
                <SelectItem value="active">Active (start sending on enrollment)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Creating…" : "Create Campaign"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Templates Dialog ──────────────────────────────────────────────────────────
function TemplatesDialog({ open, onOpenChange, templates, onCreated }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  templates: Template[]
  onCreated: () => void
}) {
  const [cloning, setCloning] = useState<string | null>(null)

  const handleUse = async (t: Template) => {
    setCloning(t.id)
    try {
      await api.post("/api/v1/campaigns", { templateId: t.id })
      toast.success(`"${t.name}" added to your campaigns as a draft — edit the message and activate`)
      onOpenChange(false)
      onCreated()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setCloning(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>Pre-built Campaign Templates</DialogTitle>
          <DialogDescription>
            Clone a proven sequence tailored to your industry. Edit the messages and activate when ready.
            Templates use Indian business examples (₹ pricing, festival names, real city names).
          </DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3">
          {templates.length === 0 ? (
            <div className="col-span-2 text-sm text-muted-foreground text-center py-8">
              No templates available for your industry yet. You can still build a campaign from scratch.
            </div>
          ) : templates.map((t) => (
            <Card key={t.id} className="hover:shadow-sm transition-shadow">
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-sm truncate">{t.name}</div>
                    <div className="text-[10px] text-muted-foreground uppercase">{t.industry.replace("_", " ")}</div>
                  </div>
                  <Badge variant="outline" className="text-[10px]">{t.steps.length} step{t.steps.length === 1 ? "" : "s"}</Badge>
                </div>
                <div className="text-xs text-muted-foreground line-clamp-2">{t.description}</div>
                <div className="space-y-1">
                  {t.steps.map((s) => (
                    <div key={s.stepNumber} className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <Badge variant="secondary" className="text-[9px] px-1.5 py-0">#{s.stepNumber}</Badge>
                      <span className="text-[10px]">{formatDelay(s.delayHours)}</span>
                      <span className="text-[10px] truncate flex-1">{s.messageTemplate.slice(0, 60)}…</span>
                    </div>
                  ))}
                </div>
                {t.recommendedFor && t.recommendedFor.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {t.recommendedFor.map((tag) => (
                      <Badge key={tag} variant="outline" className="text-[9px]">{tag.replace("_", " ")}</Badge>
                    ))}
                  </div>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full mt-2"
                  onClick={() => handleUse(t)}
                  disabled={cloning === t.id}
                >
                  {cloning === t.id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 mr-1" />}
                  Use this template
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Campaign Detail Dialog ───────────────────────────────────────────────────
function CampaignDetailDialog({ campaignId, onClose, onRefresh }: {
  campaignId: string | null
  onClose: () => void
  onRefresh: () => void
}) {
  const [detail, setDetail] = useState<{ campaign: any; stats: CampaignStats | null } | null>(null)
  const [enrollments, setEnrollments] = useState<Enrollment[]>([])
  const [loading, setLoading] = useState(false)
  const [showEnroll, setShowEnroll] = useState(false)
  const [enrollStatusFilter, setEnrollStatusFilter] = useState<string>("all")

  const load = useCallback(() => {
    if (!campaignId) { setDetail(null); setEnrollments([]); return }
    setLoading(true)
    Promise.all([
      api.get<{ campaign: any; stats: CampaignStats }>(`/api/v1/campaigns/${campaignId}`),
      api.get<{ enrollments: Enrollment[] }>(`/api/v1/campaigns/${campaignId}/enroll?limit=200`),
    ]).then(([d, e]) => {
      setDetail(d)
      setEnrollments(e.enrollments || [])
    }).catch(() => {
      setDetail(null); setEnrollments([])
    }).finally(() => setLoading(false))
  }, [campaignId])

  useEffect(() => { load() }, [load])

  const filteredEnrollments = enrollStatusFilter === "all"
    ? enrollments
    : enrollments.filter((e) => e.status === enrollStatusFilter)

  const handleCancel = async (enrollmentId: string) => {
    if (!confirm("Cancel this enrollment? The customer will stop receiving remaining steps.")) return
    try {
      await api.post(`/api/v1/campaigns/${campaignId}/cancel`, { enrollmentId })
      toast.success("Enrollment cancelled")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const campaign = detail?.campaign
  const stats = detail?.stats
  const stepCount = campaign?.steps?.length || 0

  return (
    <Dialog open={!!campaignId} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>{campaign?.name || "Campaign"}</DialogTitle>
          <DialogDescription>
            {campaign?.description || `${stepCount}-step campaign`} · {campaign?.status}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="text-sm text-muted-foreground animate-pulse p-4">Loading campaign…</div>
        ) : !campaign ? (
          <div className="text-sm text-muted-foreground">Campaign not found.</div>
        ) : (
          <div className="space-y-5">
            {/* Stats grid */}
            {stats && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <StatBox label="Enrolled" value={stats.totalEnrolled} accent />
                <StatBox label="Active" value={stats.active} color="text-green-700" />
                <StatBox label="Completed" value={stats.completed} color="text-blue-700" />
                <StatBox label="Dropped" value={stats.dropped} color="text-amber-700" />
                <StatBox label="Messages Sent" value={stats.sentCount} />
                <StatBox label="Read" value={stats.readCount} />
                <StatBox label="Open Rate" value={`${stats.openRate}%`} />
                <StatBox label="Reply Rate" value={`${stats.replyRate}%`} />
              </div>
            )}

            {/* Steps timeline */}
            <div>
              <div className="flex items-center gap-2 mb-2">
                <ListOrdered className="w-4 h-4" />
                <h4 className="text-sm font-medium">Step Sequence ({stepCount})</h4>
              </div>
              <div className="space-y-2">
                {(campaign.steps || []).map((s: CampaignStep, i: number) => {
                  const count = stats?.stepDistribution?.find((d) => d.stepNumber === s.stepNumber)?.count || 0
                  return (
                    <Card key={i} className="border-l-4 border-l-brand/40">
                      <CardContent className="p-3">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2">
                            <Badge className="bg-brand/10 text-brand text-[10px]">Step {s.stepNumber}</Badge>
                            <span className="text-[10px] text-muted-foreground">{formatDelay(s.delayHours)}</span>
                            <Badge variant="outline" className="text-[10px] capitalize">{s.channel}</Badge>
                            {s.condition && (
                              <Badge variant="outline" className="text-[10px]">{s.condition.replace("_", " ")}</Badge>
                            )}
                          </div>
                          {stats && stats.active > 0 && (
                            <span className="text-[10px] text-muted-foreground">{count} waiting</span>
                          )}
                        </div>
                        <div className="text-xs text-foreground whitespace-pre-wrap bg-secondary/30 rounded-md p-2">
                          {s.messageTemplate}
                        </div>
                      </CardContent>
                    </Card>
                  )
                })}
              </div>
            </div>

            {/* Enrollments */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  <h4 className="text-sm font-medium">Enrollments ({enrollments.length})</h4>
                </div>
                <div className="flex items-center gap-2">
                  <Select value={enrollStatusFilter} onValueChange={setEnrollStatusFilter}>
                    <SelectTrigger className="h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All ({enrollments.length})</SelectItem>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
                      <SelectItem value="cancelled">Cancelled</SelectItem>
                      <SelectItem value="opted_out">Opted out</SelectItem>
                      <SelectItem value="failed">Failed</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowEnroll(true)}>
                    <UserPlus className="w-3.5 h-3.5 mr-1" /> Enroll
                  </Button>
                </div>
              </div>
              {filteredEnrollments.length === 0 ? (
                <Card>
                  <CardContent className="p-6 text-center text-sm text-muted-foreground">
                    No enrollments yet. Click "Enroll" above to add customers to this campaign.
                  </CardContent>
                </Card>
              ) : (
                <div className="border rounded-md max-h-72 overflow-y-auto overflow-x-auto scroll-thin">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/50 sticky top-0">
                      <tr>
                        <th className="text-left text-[11px] font-medium p-2">Customer</th>
                        <th className="text-left text-[11px] font-medium p-2">Phone</th>
                        <th className="text-center text-[11px] font-medium p-2">Step</th>
                        <th className="text-left text-[11px] font-medium p-2">Status</th>
                        <th className="text-left text-[11px] font-medium p-2">Enrolled</th>
                        <th className="text-right text-[11px] font-medium p-2"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredEnrollments.map((e) => {
                        const meta = ENROLLMENT_STATUS_META[e.status] || ENROLLMENT_STATUS_META.active
                        const stepNum = Math.min(e.currentStep + 1, stepCount || 1)
                        return (
                          <tr key={e.id} className="border-t hover:bg-accent/30">
                            <td className="p-2 text-xs">{e.customerName || "—"}</td>
                            <td className="p-2 text-xs font-mono">{e.customerPhone}</td>
                            <td className="p-2 text-xs text-center">
                              <Badge variant="outline" className="text-[10px]">{stepNum}/{stepCount || "?"}</Badge>
                            </td>
                            <td className="p-2">
                              <Badge className={cn("text-[10px]", meta.color)}>{meta.label}</Badge>
                            </td>
                            <td className="p-2 text-[10px] text-muted-foreground">{formatRelativeDate(e.enrolledAt)}</td>
                            <td className="p-2 text-right">
                              {e.status === "active" && (
                                <Button variant="ghost" size="sm" className="h-7 px-2 text-red-600" onClick={() => handleCancel(e.id)}>
                                  Cancel
                                </Button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>

      {/* Enroll dialog */}
      {campaignId && (
        <EnrollDialog
          open={showEnroll}
          onOpenChange={setShowEnroll}
          campaignId={campaignId}
          onEnrolled={() => { load(); onRefresh() }}
        />
      )}
    </Dialog>
  )
}

function StatBox({ label, value, color, accent }: { label: string; value: string | number; color?: string; accent?: boolean }) {
  return (
    <div className={cn("rounded-lg p-3 border", accent ? "bg-brand/5 border-brand/30" : "bg-secondary/30 border-border")}>
      <div className={cn("text-lg font-bold", color)}>{value}</div>
      <div className="text-[10px] text-muted-foreground uppercase">{label}</div>
    </div>
  )
}

// ─── Enroll Dialog ──────────────────────────────────────────────────────────
function EnrollDialog({ open, onOpenChange, campaignId, onEnrolled }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  campaignId: string
  onEnrolled: () => void
}) {
  const [mode, setMode] = useState<"select" | "manual">("select")
  const [customers, setCustomers] = useState<Customer[]>([])
  const [search, setSearch] = useState("")
  const [segment, setSegment] = useState<string>("all")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  // Manual entry
  const [manualPhone, setManualPhone] = useState("")
  const [manualName, setManualName] = useState("")

  const load = useCallback(() => {
    setLoading(true)
    const params = new URLSearchParams({ limit: "100" })
    if (search) params.set("search", search)
    if (segment !== "all") params.set("segment", segment)
    api.get<{ customers: Customer[] }>(`/api/v1/customers?${params.toString()}`).then((d) => {
      setCustomers(d.customers || [])
    }).catch(() => setCustomers([])).finally(() => setLoading(false))
  }, [search, segment])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleEnrollSelected = async () => {
    if (selected.size === 0) return toast.error("Select at least one customer")
    setEnrolling(true)
    try {
      const bulk = customers
        .filter((c) => selected.has(c.id))
        .filter((c) => c.phone)
        .map((c) => ({
          customerId: c.id,
          customerPhone: c.phone!,
          customerName: c.name || undefined,
        }))
      if (bulk.length === 0) return toast.error("Selected customers need a phone number to enroll")
      const res = await api.post<{ enrolled: number; failed: number; results: any[] }>(`/api/v1/campaigns/${campaignId}/enroll`, { bulk })
      toast.success(`Enrolled ${res.enrolled} customer${res.enrolled === 1 ? "" : "s"}${res.failed > 0 ? ` · ${res.failed} failed` : ""}`)
      setSelected(new Set())
      onOpenChange(false)
      onEnrolled()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setEnrolling(false)
    }
  }

  const handleEnrollManual = async () => {
    if (!manualPhone.trim()) return toast.error("Phone number is required")
    setEnrolling(true)
    try {
      await api.post(`/api/v1/campaigns/${campaignId}/enroll`, {
        customerPhone: manualPhone.trim(),
        customerName: manualName.trim() || undefined,
      })
      toast.success(`Enrolled ${manualName || manualPhone} in the campaign`)
      setManualPhone(""); setManualName("")
      onOpenChange(false)
      onEnrolled()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setEnrolling(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>Enroll Customers</DialogTitle>
          <DialogDescription>Pick from your customer list or enter a phone number manually.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Button variant={mode === "select" ? "default" : "outline"} size="sm" onClick={() => setMode("select")}>
              <Users className="w-3.5 h-3.5 mr-1" /> From Customer List
            </Button>
            <Button variant={mode === "manual" ? "default" : "outline"} size="sm" onClick={() => setMode("manual")}>
              <Phone className="w-3.5 h-3.5 mr-1" /> Manual Phone
            </Button>
          </div>

          {mode === "select" ? (
            <>
              <div className="flex gap-2">
                <Input
                  placeholder="Search by name/phone..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="flex-1"
                />
                <Select value={segment} onValueChange={setSegment}>
                  <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All segments</SelectItem>
                    <SelectItem value="vip">VIP</SelectItem>
                    <SelectItem value="regular">Regular</SelectItem>
                    <SelectItem value="at_risk">At-risk</SelectItem>
                    <SelectItem value="churned">Churned</SelectItem>
                    <SelectItem value="new">New</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="border rounded-md max-h-72 overflow-y-auto scroll-thin">
                {loading ? (
                  <div className="p-4 text-sm text-muted-foreground animate-pulse text-center">Loading customers…</div>
                ) : customers.length === 0 ? (
                  <div className="p-4 text-sm text-muted-foreground text-center">No customers match your filter.</div>
                ) : customers.map((c) => {
                  const isSelected = selected.has(c.id)
                  const optedOut = !c.isOptedIn
                  return (
                    <label
                      key={c.id}
                      className={cn(
                        "flex items-center gap-3 p-2 hover:bg-accent/30 cursor-pointer border-b last:border-0",
                        isSelected && "bg-brand/5"
                      )}
                    >
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggle(c.id)}
                        disabled={optedOut}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{c.name || c.phone || "Unknown"}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{c.phone || "no phone"}</div>
                      </div>
                      <Badge variant="outline" className="text-[10px] capitalize">{c.segment}</Badge>
                      {optedOut && <Badge className="text-[10px] bg-amber-100 text-amber-700">Not opted-in</Badge>}
                    </label>
                  )
                })}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">{selected.size} selected</span>
                <Button onClick={handleEnrollSelected} disabled={enrolling || selected.size === 0} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  {enrolling ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <UserPlus className="w-3.5 h-3.5 mr-1" />}
                  Enroll {selected.size > 0 ? `${selected.size} ` : ""}Customers
                </Button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div>
                <Label htmlFor="m-phone">Customer phone (with country code)</Label>
                <Input id="m-phone" value={manualPhone} onChange={(e) => setManualPhone(e.target.value)} placeholder="e.g. 919876543210" />
                <p className="text-[10px] text-muted-foreground mt-1">No leading + or spaces. The customer will receive WhatsApp messages at this number.</p>
              </div>
              <div>
                <Label htmlFor="m-name">Customer name (optional)</Label>
                <Input id="m-name" value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="e.g. Riya Sharma" />
              </div>
              <Button onClick={handleEnrollManual} disabled={enrolling || !manualPhone.trim()} className="w-full bg-brand hover:bg-brand/90 text-brand-foreground">
                {enrolling ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <UserPlus className="w-3.5 h-3.5 mr-1" />}
                Enroll Customer
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
