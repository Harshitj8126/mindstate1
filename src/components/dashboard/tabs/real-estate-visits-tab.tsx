"use client"

/**
 * Real Estate CRM — Enhanced Site Visits sub-tab (#5 of 13).
 *
 * Beyond the existing "upcoming-visits" list (which lives in the parent
 * crm-tab.tsx header summary and is preserved unchanged), this sub-tab
 * provides the full site-visit operational workflow:
 *   • Lists ALL visits (GET /api/v1/crm/site-visits)
 *   • Grouped by date (an "agenda" view)
 *   • Reschedule a visit (POST /api/v1/crm/site-visits/[id]/reschedule)
 *   • Complete a visit (POST /api/v1/crm/site-visits/[id]/complete) with
 *     customer rating (1-5) + agent feedback fields
 *   • Status badges (scheduled / rescheduled / completed / cancelled)
 *
 * Lead / property names come from the API include relations.
 */

import { useEffect, useState, useMemo } from "react"
import {
  CalendarCheck, RefreshCw, CalendarDays, CheckCircle2, Clock, ChevronRight,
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
import { cn } from "@/lib/utils"
import {
  formatDateTime, formatDate, relativeDays, LoadingBlock, EmptyState, StatusBadge, Pill,
} from "./real-estate-shared"

interface SiteVisit {
  id: string
  scheduledAt: string
  duration?: number
  status: string
  agentNotes?: string
  customerNotes?: string
  customerRating?: number
  customerFeedback?: string
  rescheduleReason?: string
  lead?: { id: string; name: string | null; phone: string | null; email?: string | null }
  property?: { id: string; title: string; location: string | null; price?: number }
}

const VISIT_STATUS_COLORS: Record<string, string> = {
  "scheduled": "bg-amber-100 text-amber-800",
  "rescheduled": "bg-orange-100 text-orange-800",
  "completed": "bg-brand/15 text-brand",
  "cancelled": "bg-rose-100 text-rose-700",
}

export function RealEstateVisitsTab() {
  const [visits, setVisits] = useState<SiteVisit[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<"all" | "upcoming" | "completed" | "cancelled">("all")
  const [rescheduleVisit, setRescheduleVisit] = useState<SiteVisit | null>(null)
  const [completeVisit, setCompleteVisit] = useState<SiteVisit | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ visits: SiteVisit[] }>("/api/v1/crm/site-visits")
      setVisits(res.visits || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load site visits")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const filtered = useMemo(() => {
    const now = Date.now()
    if (filter === "upcoming") return visits.filter((v) => new Date(v.scheduledAt).getTime() >= now && v.status !== "cancelled" && v.status !== "completed")
    if (filter === "completed") return visits.filter((v) => v.status === "completed")
    if (filter === "cancelled") return visits.filter((v) => v.status === "cancelled")
    return visits
  }, [visits, filter])

  // Group by date (yyyy-mm-dd)
  const grouped = useMemo(() => {
    const map = new Map<string, SiteVisit[]>()
    for (const v of filtered) {
      const key = new Date(v.scheduledAt).toISOString().slice(0, 10)
      const list = map.get(key) || []
      list.push(v)
      map.set(key, list)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [filtered])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div className="text-sm text-muted-foreground">
          {visits.length} total visit{visits.length !== 1 ? "s" : ""} · grouped by date
        </div>
        <div className="flex items-center gap-2">
          <Select value={filter} onValueChange={(v: any) => setFilter(v)}>
            <SelectTrigger className="w-[140px] h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All visits</SelectItem>
              <SelectItem value="upcoming">Upcoming</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
        </div>
      </div>

      {loading ? (
        <LoadingBlock rows={4} />
      ) : filtered.length === 0 ? (
        <EmptyState icon={CalendarCheck} title="No site visits" desc="Schedule visits from a lead's detail view; they'll appear here grouped by date." />
      ) : (
        <div className="space-y-5">
          {grouped.map(([dateKey, list]) => (
            <div key={dateKey}>
              <div className="flex items-center gap-2 mb-2 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                <CalendarDays className="w-3.5 h-3.5" />
                {formatDate(dateKey)} · <span className="text-brand normal-case font-normal">{relativeDays(dateKey)}</span>
              </div>
              <div className="space-y-2">
                {list.map((v) => (
                  <Card key={v.id} className="hover:shadow-sm">
                    <CardContent className="p-4 flex items-start gap-3 flex-wrap">
                      <div className="flex items-center justify-center w-10 h-10 rounded-full bg-amber-100 text-amber-700 shrink-0">
                        <CalendarCheck className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-sm">{v.lead?.name || "Unknown lead"}</span>
                          <StatusBadge status={v.status} colorMap={VISIT_STATUS_COLORS} />
                          {v.customerRating && <Pill className="bg-brand/10 text-brand">★ {v.customerRating}/5</Pill>}
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {v.property?.title || "—"} · {v.property?.location || ""}
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-2 flex-wrap">
                          <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{formatDateTime(v.scheduledAt)}</span>
                          {v.duration && <span>· {v.duration} min</span>}
                          {v.rescheduleReason && <span className="text-orange-700">· rescheduled: {v.rescheduleReason}</span>}
                        </div>
                        {v.customerFeedback && (
                          <div className="mt-1.5 text-xs italic text-muted-foreground bg-secondary/40 p-2 rounded">
                            “{v.customerFeedback}”
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2 items-center shrink-0">
                        {(v.status === "scheduled" || v.status === "rescheduled") && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => setRescheduleVisit(v)}>Reschedule</Button>
                            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCompleteVisit(v)}>
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Complete
                            </Button>
                          </>
                        )}
                        {(v.status === "completed" || v.status === "cancelled") && (
                          <Pill className="bg-slate-100 text-slate-600">{formatDate(v.scheduledAt)}</Pill>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <RescheduleDialog
        visit={rescheduleVisit}
        onClose={() => setRescheduleVisit(null)}
        onDone={load}
      />
      <CompleteDialog
        visit={completeVisit}
        onClose={() => setCompleteVisit(null)}
        onDone={load}
      />
    </div>
  )
}

// ─── Reschedule dialog ──────────────────────────────────────────────────────

function RescheduleDialog({
  visit, onClose, onDone,
}: {
  visit: SiteVisit | null
  onClose: () => void
  onDone: () => void
}) {
  const [newScheduledAt, setNewScheduledAt] = useState("")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (visit) {
      // Pre-fill with current scheduledAt (yyyy-MM-ddTHH:mm local)
      const d = new Date(visit.scheduledAt)
      const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      setNewScheduledAt(local)
      setReason("")
    }
  }, [visit])

  const handleSave = async () => {
    if (!visit) return
    if (!newScheduledAt || !reason) {
      toast.error("New date/time and reason are required")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/site-visits/${visit.id}/reschedule`, {
        newScheduledAt: new Date(newScheduledAt).toISOString(),
        reason,
      })
      toast.success("Site visit rescheduled")
      onClose()
      onDone()
    } catch (err: any) {
      toast.error(err.message || "Failed to reschedule")
    } finally {
      setSaving(false)
    }
  }

  if (!visit) return null
  return (
    <Dialog open={!!visit} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Reschedule site visit</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">
            {visit.lead?.name} · {visit.property?.title} · currently {formatDateTime(visit.scheduledAt)}
          </div>
          <div className="space-y-1.5">
            <Label>New date & time *</Label>
            <Input type="datetime-local" value={newScheduledAt} onChange={(e) => setNewScheduledAt(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Reason *</Label>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Customer requested delay / agent unavailable..." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Reschedule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Complete dialog ─────────────────────────────────────────────────────────

function CompleteDialog({
  visit, onClose, onDone,
}: {
  visit: SiteVisit | null
  onClose: () => void
  onDone: () => void
}) {
  const [rating, setRating] = useState(4)
  const [feedback, setFeedback] = useState("")
  const [agentNotes, setAgentNotes] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (visit) {
      setRating(4)
      setFeedback("")
      setAgentNotes(visit.agentNotes || "")
    }
  }, [visit])

  const handleSave = async () => {
    if (!visit) return
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/site-visits/${visit.id}/complete`, {
        customerRating: rating,
        customerFeedback: feedback || undefined,
        agentNotes: agentNotes || undefined,
      })
      toast.success("Site visit marked complete")
      onClose()
      onDone()
    } catch (err: any) {
      toast.error(err.message || "Failed to complete visit")
    } finally {
      setSaving(false)
    }
  }

  if (!visit) return null
  return (
    <Dialog open={!!visit} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-brand" />
            Complete site visit
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">
            {visit.lead?.name} · {visit.property?.title}
          </div>
          <div className="space-y-1.5">
            <Label>Customer Rating (1-5) *</Label>
            <Select value={String(rating)} onValueChange={(v) => setRating(parseInt(v))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {[1, 2, 3, 4, 5].map((n) => (
                  <SelectItem key={n} value={String(n)}>{"★".repeat(n)}{"☆".repeat(5 - n)} ({n}/5)</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Customer Feedback</Label>
            <Textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={2} placeholder="Liked the layout, wants more parking info..." />
          </div>
          <div className="space-y-1.5">
            <Label>Agent Notes (internal)</Label>
            <Textarea value={agentNotes} onChange={(e) => setAgentNotes(e.target.value)} rows={2} placeholder="Customer ready to book 2BHK, follow up Monday..." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Mark Complete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
