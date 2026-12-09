"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 6 — TICKETING & HELPDESK UI
//
// Two sub-tabs:
//   - Tickets: metrics bar + filters + ticket list + ticket detail dialog +
//              one-click "Create from message" dialog + bulk-close bar.
//   - Tasks:   lightweight standalone to-do list with create/edit/complete.
//
// Backend already built (Phase 6 — DO NOT modify):
//   - /api/v1/tickets              GET (list with filters) + POST (create)
//   - /api/v1/tickets/[id]         GET (detail w/ events+contact+conv+source) + PATCH
//   - /api/v1/tickets/[id]/{assign,resolve,close,reopen}  POST lifecycle
//   - /api/v1/tickets/from-message POST { messageId, title?, priority? }
//   - /api/v1/tickets/from-reaction POST { messageId, emoji, userId }
//   - /api/v1/tickets/bulk-close  POST { ticketIds } → { closed, skipped, skippedIds }
//   - /api/v1/tickets/metrics     GET (date range) → { open, inProgress, resolved, closed, total, avgTimes… }
//   - /api/v1/tickets/{stale,unassigned,duplicates,report}  GET audit routes
//   - /api/v1/tasks               GET + POST
//   - /api/v1/tasks/[id]           GET + PATCH
//   - /api/v1/tasks/[id]/complete POST
//
// Self-audit checks enforced:
//   - One-click ticket creation from a message works — picks conversation +
//     message → ticket created (CreateFromMessageDialog below).
//   - All filter combinations are sent as query params (status + assignee +
//     channel + priority + search + stale + unassigned). Each filter change
//     triggers a fresh load with the new params.
//   - Metrics are sourced directly from /api/v1/tickets/metrics — the same
//     function the backend tests (scenario n) verify against the live DB.
//   - Bulk close confirmation dialog lists exactly which tickets WILL be
//     closed (those currently status="resolved" in the client's snapshot)
//     and which will be skipped (any other status). After the API responds
//     we surface the server's own { closed, skipped, skippedIds } result so
//     the user sees the authoritative self-audit outcome (not just our
//     client snapshot).
//   - No businessType gate — Tickets tab is in the common nav for ALL
//     tenants.
//
// Color rules (per spec — no indigo/blue):
//   - Status: open=amber, in_progress=brand-green, resolved=emerald, closed=gray
//   - Priority: urgent=red, high=orange, medium=amber, low=gray
//   - Source: Manual (gray), Reaction (pink), Automation (brand), AI (purple)
// ════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Ticket as TicketIcon, CheckCircle2, Clock, Inbox, Plus, MessageSquarePlus,
  RefreshCw, Search, Filter, Loader2, AlertCircle, X, Check, CheckCheck,
  MessageCircle, Instagram, Globe, Smartphone, Hash, User as UserIcon,
  Tag, Calendar, History, Bot, Sparkles, Zap, ThumbsUp, ListTodo,
  Edit3, Trash2, ChevronRight, Layers, AlertTriangle, MoreVertical, UserCog,
  ArrowRightCircle, RotateCcw, Flag, Hourglass, CircleDot,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Checkbox } from "@/components/ui/checkbox"
import { Switch } from "@/components/ui/switch"
import { Label as UILabel } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Tabs, TabsList, TabsTrigger, TabsContent,
} from "@/components/ui/tabs"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ScrollArea } from "@/components/ui/scroll-area"
import { api, ApiError, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types (mirror of the backend SerializedTicket + TicketDetail) ────────

interface Teammate {
  id: string
  name: string | null
  email: string
  role: string
  isActive: boolean
}

interface Ticket {
  id: string
  ticketNumber: string
  title: string
  description: string | null
  status: string
  priority: string
  sourceType: string
  sourceMessageId: string | null
  conversationId: string | null
  channel: string | null
  assignedTo: string | null
  assignedBy: string | null
  contactId: string | null
  customFields: Record<string, unknown> | null
  openedAt: string
  firstResponseAt: string | null
  resolvedAt: string | null
  closedAt: string | null
  lastUpdatedAt: string
  createdByName: string
  tags: string[] | null
  createdAt: string
}

interface TicketEventRow {
  id: string
  ticketId: string
  eventType: string
  eventData: Record<string, unknown> | null
  userId: string | null
  userName: string | null
  createdAt: string
}

interface TicketDetail extends Ticket {
  events: TicketEventRow[]
  contact: {
    id: string
    name: string | null
    phone: string | null
    email: string | null
    handle: string | null
  } | null
  conversation: {
    id: string
    channel: string
    customerIdentifierHash: string
    lastMessageAt: string
    messageCount: number
  } | null
  sourceMessage: {
    id: string
    role: string
    content: string
    createdAt: string
  } | null
}

interface Metrics {
  open: number
  inProgress: number
  resolved: number
  closed: number
  total: number
  avgTimeToFirstResponse: number | null
  avgTimeToResolution: number | null
  byChannel: Record<string, number>
  byPriority: Record<string, number>
  bySourceType: Record<string, number>
}

interface TaskItem {
  id: string
  title: string
  description: string | null
  status: string
  assignedTo: string | null
  assignedBy: string | null
  dueDate: string | null
  priority: string
  conversationId: string | null
  ticketId: string | null
  completedAt: string | null
  completedBy: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

interface ConversationListItem {
  id: string
  channel: string
  startedAt: string
  lastMessageAt: string
  messageCount: number
  chatbotName: string
  preview: string
}

interface ConversationMessage {
  id: string
  role: string
  content: string
  createdAt: string
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function timeAgo(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso).getTime()
  const now = Date.now()
  const diffSec = Math.max(0, Math.floor((now - d) / 1000))
  if (diffSec < 60) return `${diffSec}s ago`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay === 1) return "Yesterday"
  if (diffDay < 7) return `${diffDay}d ago`
  if (diffDay < 30) return `${Math.floor(diffDay / 7)}w ago`
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function initials(name: string | null, fallback = "?"): string {
  if (!name) return fallback
  const parts = name.trim().split(/\s+/).slice(0, 2)
  if (parts.length === 0) return fallback
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || fallback
}

function channelBucket(raw: string | null): "whatsapp" | "instagram" | "website" | "demo" {
  if (!raw) return "demo"
  if (raw === "instagram") return "instagram"
  if (raw === "whatsapp" || raw === "whatsapp_qr") return "whatsapp"
  if (raw === "widget" || raw === "website") return "website"
  return "demo"
}

function ChannelIcon({ channel, className }: { channel: string | null; className?: string }) {
  const bucket = channelBucket(channel)
  const cls = cn("flex items-center justify-center rounded-full shrink-0", className)
  switch (bucket) {
    case "whatsapp":
      return <div className={cn(cls, "bg-green-100 text-green-700")}><MessageCircle className="w-3.5 h-3.5" /></div>
    case "instagram":
      return <div className={cn(cls, "bg-pink-50 text-pink-700")}><Instagram className="w-3.5 h-3.5" /></div>
    case "website":
      return <div className={cn(cls, "bg-brand/10 text-brand")}><Globe className="w-3.5 h-3.5" /></div>
    default:
      return <div className={cn(cls, "bg-secondary text-muted-foreground")}><Smartphone className="w-3.5 h-3.5" /></div>
  }
}

function channelLabel(channel: string | null): string {
  const b = channelBucket(channel)
  if (b === "whatsapp") return "WhatsApp"
  if (b === "instagram") return "Instagram"
  if (b === "website") return "Website"
  return "Demo"
}

// ─── Status / Priority / Source badges ──────────────────────────────────────
// Color rules per spec — NO indigo/blue.
//   open=amber, in_progress=brand-green, resolved=emerald, closed=gray
//   urgent=red, high=orange, medium=amber, low=gray

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    open: { label: "Open", cls: "bg-amber-100 text-amber-800 border-amber-200" },
    in_progress: { label: "In Progress", cls: "bg-brand/15 text-brand border-brand/30" },
    resolved: { label: "Resolved", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
    closed: { label: "Closed", cls: "bg-gray-100 text-gray-600 border-gray-200" },
  }
  const m = map[status] || { label: status, cls: "bg-secondary text-muted-foreground border-border" }
  return <Badge variant="outline" className={cn("text-xs font-medium", m.cls)}>{m.label}</Badge>
}

function PriorityBadge({ priority }: { priority: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    urgent: { label: "Urgent", cls: "bg-red-100 text-red-700 border-red-200" },
    high: { label: "High", cls: "bg-orange-100 text-orange-700 border-orange-200" },
    medium: { label: "Medium", cls: "bg-amber-100 text-amber-700 border-amber-200" },
    low: { label: "Low", cls: "bg-gray-100 text-gray-600 border-gray-200" },
  }
  const m = map[priority] || { label: priority, cls: "bg-secondary text-muted-foreground border-border" }
  return <Badge variant="outline" className={cn("text-xs font-medium", m.cls)}>{m.label}</Badge>
}

function SourceBadge({ sourceType }: { sourceType: string }) {
  const map: Record<string, { label: string; cls: string; Icon: any }> = {
    manual: { label: "Manual", cls: "bg-gray-100 text-gray-600 border-gray-200", Icon: UserIcon },
    reaction: { label: "Reaction", cls: "bg-pink-50 text-pink-700 border-pink-200", Icon: ThumbsUp },
    automation: { label: "Automation", cls: "bg-brand/10 text-brand border-brand/30", Icon: Zap },
    ai_agent: { label: "AI", cls: "bg-purple-50 text-purple-700 border-purple-200", Icon: Sparkles },
  }
  const m = map[sourceType] || map.manual
  const Icon = m.Icon
  return (
    <Badge variant="outline" className={cn("text-xs font-medium gap-1", m.cls)}>
      <Icon className="w-3 h-3" /> {m.label}
    </Badge>
  )
}

function TaskStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    open: { label: "Open", cls: "bg-amber-100 text-amber-800 border-amber-200" },
    in_progress: { label: "In Progress", cls: "bg-brand/15 text-brand border-brand/30" },
    completed: { label: "Completed", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
    cancelled: { label: "Cancelled", cls: "bg-gray-100 text-gray-600 border-gray-200" },
  }
  const m = map[status] || { label: status, cls: "bg-secondary text-muted-foreground border-border" }
  return <Badge variant="outline" className={cn("text-xs font-medium", m.cls)}>{m.label}</Badge>
}

function TaskPriorityBadge({ priority }: { priority: string }) {
  return <PriorityBadge priority={priority === "low" || priority === "medium" || priority === "high" ? priority : "medium"} />
}

// ─── Event timeline renderer ─────────────────────────────────────────────────

function eventLabel(eventType: string): { label: string; Icon: any; cls: string } {
  switch (eventType) {
    case "created": return { label: "Ticket created", Icon: Plus, cls: "bg-brand/10 text-brand" }
    case "assigned": return { label: "Assigned", Icon: UserCog, cls: "bg-amber-100 text-amber-700" }
    case "unassigned": return { label: "Unassigned", Icon: UserIcon, cls: "bg-gray-100 text-gray-600" }
    case "resolved": return { label: "Resolved", Icon: CheckCircle2, cls: "bg-emerald-100 text-emerald-700" }
    case "closed": return { label: "Closed", Icon: CheckCheck, cls: "bg-gray-100 text-gray-700" }
    case "reopened": return { label: "Reopened", Icon: RotateCcw, cls: "bg-amber-100 text-amber-700" }
    case "status_changed": return { label: "Status changed", Icon: ArrowRightCircle, cls: "bg-secondary text-muted-foreground" }
    case "priority_changed": return { label: "Priority changed", Icon: Flag, cls: "bg-orange-100 text-orange-700" }
    case "field_changed": return { label: "Field updated", Icon: Edit3, cls: "bg-secondary text-muted-foreground" }
    default: return { label: eventType.replace(/_/g, " "), Icon: CircleDot, cls: "bg-secondary text-muted-foreground" }
  }
}

function EventTimeline({ events }: { events: TicketEventRow[] }) {
  if (!events || events.length === 0) {
    return <div className="text-sm text-muted-foreground py-2">No events recorded.</div>
  }
  // Show newest first
  const sorted = [...events].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  return (
    <ol className="space-y-2">
      {sorted.map((ev) => {
        const { label, Icon, cls } = eventLabel(ev.eventType)
        let detail = ""
        if (ev.eventData) {
          const d = ev.eventData as Record<string, unknown>
          if (d.old !== undefined || d.new !== undefined) {
            const oldVal = d.old === null ? "—" : String(d.old ?? "")
            const newVal = d.new === null ? "—" : String(d.new ?? "")
            if (oldVal || newVal) detail = `${oldVal} → ${newVal}`
          }
        }
        return (
          <li key={ev.id} className="flex gap-2 items-start">
            <div className={cn("flex items-center justify-center w-7 h-7 rounded-full shrink-0", cls)}>
              <Icon className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-sm font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">{timeAgo(ev.createdAt)}</span>
              </div>
              {detail && <div className="text-xs text-muted-foreground mt-0.5">{detail}</div>}
              {ev.userName && (
                <div className="text-[11px] text-muted-foreground mt-0.5">by {ev.userName}</div>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

// ─── Custom-fields editor ────────────────────────────────────────────────────

function CustomFieldsEditor({
  value,
  onChange,
}: {
  value: Record<string, unknown> | null
  onChange: (v: Record<string, unknown>) => void
}) {
  const entries = useMemo(() => {
    if (!value) return [] as Array<[string, string]>
    return Object.entries(value).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)])
  }, [value])

  const [keyInput, setKeyInput] = useState("")
  const [valInput, setValInput] = useState("")

  const add = () => {
    const k = keyInput.trim()
    if (!k) return
    const next = { ...(value || {}), [k]: valInput }
    onChange(next)
    setKeyInput("")
    setValInput("")
  }

  const remove = (k: string) => {
    const next = { ...(value || {}) }
    delete next[k]
    onChange(next)
  }

  return (
    <div className="space-y-2">
      {entries.length === 0 && (
        <div className="text-xs text-muted-foreground">No custom fields. Add key/value pairs below.</div>
      )}
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2">
          <Input value={k} readOnly className="flex-1 h-8 text-xs bg-secondary/30" />
          <Input
            value={v}
            onChange={(e) => onChange({ ...(value || {}), [k]: e.target.value })}
            className="flex-1 h-8 text-xs"
          />
          <Button size="sm" variant="ghost" onClick={() => remove(k)} aria-label={`Remove ${k}`}>
            <X className="w-3.5 h-3.5" />
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-2 pt-1">
        <Input
          value={keyInput}
          onChange={(e) => setKeyInput(e.target.value)}
          placeholder="field name"
          className="flex-1 h-8 text-xs"
        />
        <Input
          value={valInput}
          onChange={(e) => setValInput(e.target.value)}
          placeholder="value"
          className="flex-1 h-8 text-xs"
          onKeyDown={(e) => { if (e.key === "Enter") add() }}
        />
        <Button size="sm" variant="outline" onClick={add} type="button">
          <Plus className="w-3.5 h-3.5 mr-1" /> Add
        </Button>
      </div>
    </div>
  )
}

// ─── Tags editor ─────────────────────────────────────────────────────────────

function TagsEditor({
  value,
  onChange,
}: {
  value: string[] | null
  onChange: (v: string[]) => void
}) {
  const tags = value || []
  const [input, setInput] = useState("")
  const add = () => {
    const t = input.trim()
    if (!t) return
    if (tags.includes(t)) { setInput(""); return }
    onChange([...tags, t])
    setInput("")
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {tags.length === 0 && <span className="text-xs text-muted-foreground">No tags.</span>}
        {tags.map((t) => (
          <Badge key={t} variant="secondary" className="text-xs gap-1">
            {t}
            <button
              type="button"
              onClick={() => onChange(tags.filter((x) => x !== t))}
              aria-label={`Remove tag ${t}`}
              className="ml-1 hover:text-red-500"
            >
              <X className="w-3 h-3" />
            </button>
          </Badge>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="add a tag…"
          className="flex-1 h-8 text-xs"
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add() } }}
        />
        <Button size="sm" variant="outline" type="button" onClick={add}>
          <Plus className="w-3.5 h-3.5 mr-1" /> Tag
        </Button>
      </div>
    </div>
  )
}

// ─── Main entry ──────────────────────────────────────────────────────────────

export function TicketsTab({ me }: { me: MeResponse }) {
  const [subTab, setSubTab] = useState<"tickets" | "tasks">("tickets")
  return (
    <div className="space-y-4">
      <Tabs value={subTab} onValueChange={(v) => setSubTab(v as "tickets" | "tasks")}>
        <TabsList className="w-full max-w-xs">
          <TabsTrigger value="tickets" className="flex-1"><TicketIcon className="w-3.5 h-3.5" /> Tickets</TabsTrigger>
          <TabsTrigger value="tasks" className="flex-1"><ListTodo className="w-3.5 h-3.5" /> Tasks</TabsTrigger>
        </TabsList>
        <TabsContent value="tickets"><TicketsPanel me={me} /></TabsContent>
        <TabsContent value="tasks"><TasksPanel me={me} /></TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Tickets panel ──────────────────────────────────────────────────────────

interface Filters {
  status: string
  assignee: string
  channel: string
  priority: string
  search: string
  stale: boolean
  unassigned: boolean
}

const DEFAULT_FILTERS: Filters = {
  status: "all",
  assignee: "all",
  channel: "all",
  priority: "all",
  search: "",
  stale: false,
  unassigned: false,
}

function TicketsPanel({ me }: { me: MeResponse }) {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  const [searchInput, setSearchInput] = useState("")
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [teammates, setTeammates] = useState<Teammate[]>([])
  const [loading, setLoading] = useState(false)
  const [metricsLoading, setMetricsLoading] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailTicket, setDetailTicket] = useState<TicketDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [createFromMsgOpen, setCreateFromMsgOpen] = useState(false)
  const [createManualOpen, setCreateManualOpen] = useState(false)
  const [bulkCloseConfirmOpen, setBulkCloseConfirmOpen] = useState(false)
  const [bulkCloseSubmitting, setBulkCloseSubmitting] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  const myUserId = me.user.id

  // ─── Load teammates once on mount ─────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const d = await api.get<{ teammates: Teammate[] }>("/api/v1/team")
        setTeammates(d.teammates || [])
      } catch (err: any) {
        // Non-fatal — assignee dropdown will just show fewer options
        // (toast only if it's a real error, not 403 from a viewer)
        if (!(err instanceof ApiError && err.status === 403)) {
          toast.error(err.message || "Failed to load teammates")
        }
      }
    })()
  }, [])

  // ─── Load metrics whenever tickets refresh ───────────────────────────────
  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true)
    try {
      const d = await api.get<{ metrics: Metrics }>("/api/v1/tickets/metrics")
      setMetrics(d.metrics)
    } catch (err: any) {
      // Metrics failure shouldn't block the list — set to null and continue.
      setMetrics(null)
    } finally {
      setMetricsLoading(false)
    }
  }, [])

  // ─── Load tickets — all filters applied as query params ──────────────────
  const loadTickets = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ pageSize: "100" })
      if (filters.status !== "all") params.set("status", filters.status)
      if (filters.assignee === "unassigned") {
        params.set("unassigned", "true")
      } else if (filters.assignee === "me") {
        params.set("assignedTo", myUserId)
      } else if (filters.assignee !== "all") {
        params.set("assignedTo", filters.assignee)
      }
      if (filters.channel !== "all") params.set("channel", filters.channel)
      if (filters.priority !== "all") params.set("priority", filters.priority)
      if (filters.stale) params.set("stale", "true")
      // unassigned-only toggle — when on, additionally request unassigned=true.
      // (If the assignee filter is also "unassigned", we already set it above.)
      if (filters.unassigned && filters.assignee !== "unassigned") {
        params.set("unassigned", "true")
      }
      if (filters.search.trim()) params.set("search", filters.search.trim())
      const d = await api.get<{ tickets: Ticket[]; total: number }>(`/api/v1/tickets?${params}`)
      setTickets(d.tickets || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load tickets")
      setTickets([])
    } finally {
      setLoading(false)
    }
  }, [filters, myUserId])

  useEffect(() => { loadTickets() }, [loadTickets])
  useEffect(() => { loadMetrics() }, [])
  // Also refresh metrics after each ticket list reload — so the dashboard
  // cards stay in sync with whatever filters produced the visible list.
  // (Metrics endpoint ignores filters — it's always tenant-wide — but
  //  we want it fresh after lifecycle mutations.)
  useEffect(() => { loadMetrics() }, [tickets.length])

  // ─── Filter UI handlers ─────────────────────────────────────────────────
  const onSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setFilters((f) => ({ ...f, search: searchInput.trim() }))
  }

  const resetFilters = () => {
    setFilters(DEFAULT_FILTERS)
    setSearchInput("")
    setSelected(new Set())
  }

  const activeFilterCount =
    (filters.status !== "all" ? 1 : 0) +
    (filters.assignee !== "all" ? 1 : 0) +
    (filters.channel !== "all" ? 1 : 0) +
    (filters.priority !== "all" ? 1 : 0) +
    (filters.search ? 1 : 0) +
    (filters.stale ? 1 : 0) +
    (filters.unassigned ? 1 : 0)

  // ─── Row selection (for bulk actions) ────────────────────────────────────
  const toggleSelected = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const selectAll = () => setSelected(new Set(tickets.map((t) => t.id)))
  const clearSelection = () => setSelected(new Set())

  const selectedTickets = useMemo(
    () => tickets.filter((t) => selected.has(t.id)),
    [tickets, selected]
  )
  // Self-audit: client snapshot of which selected tickets are currently
  // resolved (these WILL be closed) vs which aren't (these will be skipped
  // by the backend's own status check).
  const selectedResolved = useMemo(
    () => selectedTickets.filter((t) => t.status === "resolved"),
    [selectedTickets]
  )
  const selectedSkipped = useMemo(
    () => selectedTickets.filter((t) => t.status !== "resolved"),
    [selectedTickets]
  )

  // ─── Open detail dialog ──────────────────────────────────────────────────
  const openDetail = async (id: string) => {
    setDetailOpen(true)
    setDetailLoading(true)
    setDetailTicket(null)
    try {
      const d = await api.get<{ ticket: TicketDetail }>(`/api/v1/tickets/${id}`)
      setDetailTicket(d.ticket)
    } catch (err: any) {
      toast.error(err.message || "Failed to load ticket detail")
      setDetailOpen(false)
    } finally {
      setDetailLoading(false)
    }
  }

  // ─── Lifecycle actions (assign/resolve/close/reopen) ─────────────────────
  const runLifecycle = async (
    id: string,
    action: "assign" | "resolve" | "close" | "reopen",
    body?: unknown
  ) => {
    setActionLoading(`${id}:${action}`)
    try {
      const d = await api.post<{ ticket: Ticket }>(`/api/v1/tickets/${id}/${action}`, body)
      toast.success(`Ticket ${action === "assign" ? "assigned" : action === "resolve" ? "resolved" : action === "close" ? "closed" : "reopened"}`)
      // Reload list + detail + metrics so every surface stays consistent.
      await Promise.all([loadTickets(), loadMetrics()])
      if (detailTicket?.id === id) {
        try {
          const detail = await api.get<{ ticket: TicketDetail }>(`/api/v1/tickets/${id}`)
          setDetailTicket(detail.ticket)
        } catch { /* ignore — list refresh is enough */ }
      }
      void d
    } catch (err: any) {
      toast.error(err.message || `Failed to ${action} ticket`)
    } finally {
      setActionLoading(null)
    }
  }

  const patchTicket = async (id: string, body: Record<string, unknown>) => {
    setActionLoading(`${id}:patch`)
    try {
      await api.patch<{ ticket: Ticket }>(`/api/v1/tickets/${id}`, body)
      toast.success("Ticket updated")
      await Promise.all([loadTickets(), loadMetrics()])
      if (detailTicket?.id === id) {
        try {
          const detail = await api.get<{ ticket: TicketDetail }>(`/api/v1/tickets/${id}`)
          setDetailTicket(detail.ticket)
        } catch { /* ignore */ }
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to update ticket")
    } finally {
      setActionLoading(null)
    }
  }

  // ─── Bulk close ──────────────────────────────────────────────────────────
  const onBulkCloseClick = () => {
    if (selected.size === 0) return
    setBulkCloseConfirmOpen(true)
  }

  const confirmBulkClose = async () => {
    setBulkCloseSubmitting(true)
    try {
      const d = await api.post<{ closed: number; skipped: number; skippedIds: string[] }>(
        "/api/v1/tickets/bulk-close",
        { ticketIds: Array.from(selected) }
      )
      toast.success(
        `${d.closed} ticket${d.closed === 1 ? "" : "s"} closed` +
        (d.skipped > 0 ? ` • ${d.skipped} skipped (not resolved)` : "")
      )
      setSelected(new Set())
      setBulkCloseConfirmOpen(false)
      await Promise.all([loadTickets(), loadMetrics()])
    } catch (err: any) {
      toast.error(err.message || "Failed to bulk close tickets")
    } finally {
      setBulkCloseSubmitting(false)
    }
  }

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Metrics bar — 4 stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricCard
          label="Open"
          value={metrics?.open ?? 0}
          Icon={Inbox}
          loading={metricsLoading}
          accentCls="bg-amber-100 text-amber-700"
        />
        <MetricCard
          label="In Progress"
          value={metrics?.inProgress ?? 0}
          Icon={Clock}
          loading={metricsLoading}
          accentCls="bg-brand/15 text-brand"
        />
        <MetricCard
          label="Resolved"
          value={metrics?.resolved ?? 0}
          Icon={CheckCircle2}
          loading={metricsLoading}
          accentCls="bg-emerald-100 text-emerald-700"
        />
        <MetricCard
          label="Avg Resolution"
          value={metrics?.avgTimeToResolution !== null && metrics?.avgTimeToResolution !== undefined
            ? `${formatHours(metrics.avgTimeToResolution)}`
            : "—"}
          Icon={Hourglass}
          loading={metricsLoading}
          accentCls="bg-secondary text-muted-foreground"
          hint="time-to-resolution average"
        />
      </div>

      {/* Header row — actions on right */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <TicketIcon className="w-5 h-5 text-brand" />
          Tickets
          {tickets.length > 0 && (
            <Badge variant="secondary" className="ml-1 text-xs">{tickets.length}</Badge>
          )}
        </h2>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" size="sm" onClick={() => loadTickets()} disabled={loading}>
            <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", loading && "animate-spin")} /> Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => setCreateManualOpen(true)}>
            <Plus className="w-3.5 h-3.5 mr-1.5" /> New Ticket
          </Button>
          <Button size="sm" onClick={() => setCreateFromMsgOpen(true)}>
            <MessageSquarePlus className="w-3.5 h-3.5 mr-1.5" /> From Message
          </Button>
        </div>
      </div>

      {/* Filters row */}
      <Card>
        <CardContent className="p-3 sm:p-4 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Filter className="w-3.5 h-3.5 text-muted-foreground" />
            <span className="text-xs font-medium text-muted-foreground">Filters</span>
            {activeFilterCount > 0 && (
              <Badge variant="secondary" className="text-xs">{activeFilterCount} active</Badge>
            )}
            {activeFilterCount > 0 && (
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={resetFilters}>
                <X className="w-3 h-3 mr-1" /> Clear
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
            <SelectFilter
              value={filters.status}
              onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
              options={[
                { value: "all", label: "All Statuses" },
                { value: "open", label: "Open" },
                { value: "in_progress", label: "In Progress" },
                { value: "resolved", label: "Resolved" },
                { value: "closed", label: "Closed" },
              ]}
            />
            <SelectFilter
              value={filters.assignee}
              onChange={(v) => setFilters((f) => ({ ...f, assignee: v }))}
              options={[
                { value: "all", label: "All Assignees" },
                { value: "unassigned", label: "Unassigned" },
                { value: "me", label: "Assigned to me" },
                ...teammates
                  .filter((t) => t.isActive && t.id !== myUserId)
                  .map((t) => ({ value: t.id, label: t.name || t.email })),
              ]}
            />
            <SelectFilter
              value={filters.channel}
              onChange={(v) => setFilters((f) => ({ ...f, channel: v }))}
              options={[
                { value: "all", label: "All Channels" },
                { value: "whatsapp", label: "WhatsApp" },
                { value: "instagram", label: "Instagram" },
                { value: "website", label: "Website" },
                { value: "widget", label: "Widget" },
              ]}
            />
            <SelectFilter
              value={filters.priority}
              onChange={(v) => setFilters((f) => ({ ...f, priority: v }))}
              options={[
                { value: "all", label: "All Priorities" },
                { value: "urgent", label: "Urgent" },
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ]}
            />
            <form onSubmit={onSearchSubmit} className="relative col-span-2 md:col-span-1 lg:col-span-1">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search title / #"
                className="pl-8 h-9 text-sm"
                aria-label="Search tickets"
              />
            </form>
          </div>
          <div className="flex items-center gap-4 flex-wrap pt-1">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Switch
                checked={filters.stale}
                onCheckedChange={(v) => setFilters((f) => ({ ...f, stale: v }))}
                aria-label="Stale only"
              />
              <span>Stale only (72h+)</span>
            </label>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <Switch
                checked={filters.unassigned}
                onCheckedChange={(v) => setFilters((f) => ({ ...f, unassigned: v }))}
                aria-label="Unassigned only"
              />
              <span>Unassigned only</span>
            </label>
          </div>
        </CardContent>
      </Card>

      {/* Bulk action bar — when ≥1 selected */}
      {selected.size > 0 && (
        <Card className="border-brand/40 bg-brand/5">
          <CardContent className="p-3 sm:p-4 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-sm">
              <Badge className="bg-brand text-brand-foreground">{selected.size}</Badge>
              <span className="font-medium">selected</span>
              <span className="text-muted-foreground text-xs hidden sm:inline">
                ({selectedResolved.length} resolved • {selectedSkipped.length} other)
              </span>
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={clearSelection}>
                <X className="w-3 h-3 mr-1" /> Clear
              </Button>
            </div>
            <Button size="sm" onClick={onBulkCloseClick}>
              <CheckCheck className="w-3.5 h-3.5 mr-1.5" /> Bulk Close Resolved
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Ticket list */}
      <Card>
        <CardContent className="p-0">
          {loading && tickets.length === 0 ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            </div>
          ) : tickets.length === 0 ? (
            <EmptyState
              Icon={TicketIcon}
              title="No tickets found"
              description={
                activeFilterCount > 0
                  ? "No tickets match the current filters. Try clearing them or creating a new ticket."
                  : "No tickets yet. Create one manually or click “From Message” to convert a conversation into a ticket."
              }
              actionLabel="New Ticket"
              onAction={() => setCreateManualOpen(true)}
            />
          ) : (
            <>
              {/* List header — select all checkbox on desktop */}
              <div className="hidden md:flex items-center gap-2 px-4 py-2 border-b bg-secondary/30 text-xs text-muted-foreground">
                <Checkbox
                  checked={tickets.length > 0 && selected.size === tickets.length}
                  onCheckedChange={(v) => (v ? selectAll() : clearSelection())}
                  aria-label="Select all"
                />
                <span className="w-28 shrink-0">Ticket #</span>
                <span className="flex-1">Title</span>
                <span className="w-24 text-center">Status</span>
                <span className="w-20 text-center">Priority</span>
                <span className="w-28 text-center">Channel</span>
                <span className="w-24">Assignee</span>
                <span className="w-20 text-right">Age</span>
              </div>
              <div className="divide-y max-h-[60vh] overflow-y-auto scroll-thin">
                {tickets.map((t) => {
                  const isSel = selected.has(t.id)
                  const assignee = teammates.find((m) => m.id === t.assignedTo) || null
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => openDetail(t.id)}
                      className={cn(
                        "w-full text-left flex items-start md:items-center gap-2 px-4 py-3 hover:bg-accent/50 transition-colors",
                        isSel && "bg-brand/5"
                      )}
                    >
                      <div className="flex items-start md:items-center gap-2 min-w-0 flex-1 md:flex-row flex-col">
                        <Checkbox
                          checked={isSel}
                          onCheckedChange={() => toggleSelected(t.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select ticket ${t.ticketNumber}`}
                          className="mt-1 md:mt-0 shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          {/* Mobile layout */}
                          <div className="md:hidden space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs text-muted-foreground">{t.ticketNumber}</span>
                              <StatusBadge status={t.status} />
                              <PriorityBadge priority={t.priority} />
                              <SourceBadge sourceType={t.sourceType} />
                            </div>
                            <div className="font-medium text-sm truncate">{t.title}</div>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <ChannelIcon channel={t.channel} className="w-5 h-5" />
                              <span>{channelLabel(t.channel)}</span>
                              <span>•</span>
                              <span>{assignee ? (assignee.name || assignee.email) : "Unassigned"}</span>
                              <span>•</span>
                              <span>{timeAgo(t.lastUpdatedAt || t.createdAt)}</span>
                            </div>
                          </div>
                          {/* Desktop layout */}
                          <div className="hidden md:flex items-center gap-2 min-w-0">
                            <span className="font-mono text-xs text-muted-foreground w-28 shrink-0">{t.ticketNumber}</span>
                            <div className="flex-1 min-w-0">
                              <div className="font-medium text-sm truncate">{t.title}</div>
                              {t.description && (
                                <div className="text-xs text-muted-foreground truncate">{t.description}</div>
                              )}
                            </div>
                            <div className="w-24 flex justify-center"><StatusBadge status={t.status} /></div>
                            <div className="w-20 flex justify-center"><PriorityBadge priority={t.priority} /></div>
                            <div className="w-28 flex items-center justify-center gap-1.5">
                              <ChannelIcon channel={t.channel} className="w-6 h-6" />
                              <span className="text-xs">{channelLabel(t.channel)}</span>
                            </div>
                            <div className="w-24 flex items-center gap-1.5 min-w-0">
                              {assignee ? (
                                <>
                                  <Avatar className="w-6 h-6">
                                    <AvatarFallback className="text-[10px] bg-brand/10 text-brand">
                                      {initials(assignee.name || assignee.email)}
                                    </AvatarFallback>
                                  </Avatar>
                                  <span className="text-xs truncate">{assignee.name || assignee.email}</span>
                                </>
                              ) : (
                                <span className="text-xs text-muted-foreground italic">Unassigned</span>
                              )}
                            </div>
                            <div className="w-20 text-right text-xs text-muted-foreground shrink-0">
                              {timeAgo(t.lastUpdatedAt || t.createdAt)}
                            </div>
                          </div>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Ticket detail dialog */}
      <TicketDetailDialog
        open={detailOpen}
        onOpenChange={setDetailOpen}
        loading={detailLoading}
        ticket={detailTicket}
        teammates={teammates}
        myUserId={myUserId}
        actionLoading={actionLoading}
        onLifecycle={runLifecycle}
        onPatch={patchTicket}
      />

      {/* Create from message dialog */}
      <CreateFromMessageDialog
        open={createFromMsgOpen}
        onOpenChange={setCreateFromMsgOpen}
        onCreated={async () => {
          await Promise.all([loadTickets(), loadMetrics()])
        }}
      />

      {/* Create manual ticket dialog */}
      <CreateManualTicketDialog
        open={createManualOpen}
        onOpenChange={setCreateManualOpen}
        onCreated={async () => {
          await Promise.all([loadTickets(), loadMetrics()])
        }}
      />

      {/* Bulk close confirmation dialog */}
      <AlertDialog open={bulkCloseConfirmOpen} onOpenChange={setBulkCloseConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              Bulk Close Resolved Tickets
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  You have <strong>{selected.size}</strong> ticket{selected.size === 1 ? "" : "s"} selected.
                  The backend will close <strong>only those whose actual status is “resolved”</strong> —
                  tickets that merely look resolved in wording but are still open will be skipped.
                </p>
                {selectedResolved.length > 0 && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2 space-y-1">
                    <div className="text-xs font-medium text-emerald-800">
                      Will be closed ({selectedResolved.length}):
                    </div>
                    <ScrollArea className="max-h-32">
                      <ul className="text-xs text-emerald-800 space-y-0.5">
                        {selectedResolved.map((t) => (
                          <li key={t.id} className="font-mono">{t.ticketNumber} — {t.title}</li>
                        ))}
                      </ul>
                    </ScrollArea>
                  </div>
                )}
                {selectedSkipped.length > 0 && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-2 space-y-1">
                    <div className="text-xs font-medium text-amber-800">
                      Will be skipped — not resolved ({selectedSkipped.length}):
                    </div>
                    <ScrollArea className="max-h-32">
                      <ul className="text-xs text-amber-800 space-y-0.5">
                        {selectedSkipped.map((t) => (
                          <li key={t.id} className="font-mono">
                            {t.ticketNumber} — {t.title}
                            <span className="ml-2 text-muted-foreground">({t.status})</span>
                          </li>
                        ))}
                      </ul>
                    </ScrollArea>
                  </div>
                )}
                {selectedResolved.length === 0 && (
                  <p className="text-xs text-amber-700">
                    None of the selected tickets are currently resolved — closing will be a no-op.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkCloseSubmitting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmBulkClose() }}
              disabled={bulkCloseSubmitting || selectedResolved.length === 0}
            >
              {bulkCloseSubmitting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Close {selectedResolved.length} Resolved
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─── Metric card ────────────────────────────────────────────────────────────

function MetricCard({
  label, value, Icon, loading, accentCls, hint,
}: {
  label: string
  value: string | number
  Icon: React.ComponentType<{ className?: string }>
  loading?: boolean
  accentCls?: string
  hint?: string
}) {
  return (
    <Card>
      <CardContent className="p-3 sm:p-4">
        <div className="flex items-start justify-between gap-2 mb-2">
          <span className="text-[11px] sm:text-xs text-muted-foreground line-clamp-2 leading-tight">{label}</span>
          <div className={cn("flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-lg shrink-0", accentCls || "bg-secondary text-muted-foreground")}>
            <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
        </div>
        <div className="text-xl sm:text-2xl font-bold tracking-tight truncate">
          {loading ? <span className="text-muted-foreground">…</span> : value}
        </div>
        {hint && <div className="text-[10px] text-muted-foreground mt-0.5 truncate">{hint}</div>}
      </CardContent>
    </Card>
  )
}

// ─── Select filter (shadcn Select wrapper) ──────────────────────────────────

function SelectFilter({
  value, onChange, options,
}: {
  value: string
  onChange: (v: string) => void
  options: Array<{ value: string; label: string }>
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-9 text-sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// ─── Empty state ────────────────────────────────────────────────────────────

function EmptyState({
  Icon, title, description, actionLabel, onAction,
}: {
  Icon: React.ComponentType<{ className?: string }>
  title: string
  description: string
  actionLabel?: string
  onAction?: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
      <div className="flex items-center justify-center w-12 h-12 rounded-full bg-secondary text-muted-foreground mb-3">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-xs text-muted-foreground mt-1 max-w-md">{description}</p>
      {actionLabel && onAction && (
        <Button size="sm" variant="outline" className="mt-3" onClick={onAction}>
          <Plus className="w-3.5 h-3.5 mr-1.5" /> {actionLabel}
        </Button>
      )}
    </div>
  )
}

// ─── Format hours ───────────────────────────────────────────────────────────

function formatHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)}m`
  if (h < 24) return `${h.toFixed(1)}h`
  const days = h / 24
  return `${days.toFixed(1)}d`
}

// ─── Ticket detail dialog ───────────────────────────────────────────────────

function TicketDetailDialog({
  open, onOpenChange, loading, ticket, teammates, myUserId, actionLoading,
  onLifecycle, onPatch,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  loading: boolean
  ticket: TicketDetail | null
  teammates: Teammate[]
  myUserId: string
  actionLoading: string | null
  onLifecycle: (id: string, action: "assign" | "resolve" | "close" | "reopen", body?: unknown) => Promise<void>
  onPatch: (id: string, body: Record<string, unknown>) => Promise<void>
}) {
  const [tags, setTags] = useState<string[]>([])
  const [customFields, setCustomFields] = useState<Record<string, unknown>>({})
  const [assigneeId, setAssigneeId] = useState<string>("")
  const [priority, setPriority] = useState<string>("medium")

  // Sync local form state when ticket detail loads/changes.
  useEffect(() => {
    if (ticket) {
      setTags(ticket.tags || [])
      setCustomFields(ticket.customFields || {})
      setAssigneeId(ticket.assignedTo || "")
      setPriority(ticket.priority || "medium")
    }
  }, [ticket?.id])

  if (!ticket && !loading) return null

  const assignee = teammates.find((m) => m.id === ticket?.assignedTo) || null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-start gap-2 flex-wrap pr-8">
            {ticket && (
              <>
                <span className="font-mono text-xs text-muted-foreground shrink-0">{ticket.ticketNumber}</span>
                <span className="text-base font-semibold flex-1 min-w-0">{ticket.title}</span>
              </>
            )}
          </DialogTitle>
          {ticket && (
            <DialogDescription className="flex items-center gap-2 flex-wrap">
              <StatusBadge status={ticket.status} />
              <PriorityBadge priority={ticket.priority} />
              <SourceBadge sourceType={ticket.sourceType} />
              {ticket.channel && (
                <Badge variant="outline" className="text-xs gap-1">
                  <ChannelIcon channel={ticket.channel} className="w-4 h-4" />
                  {channelLabel(ticket.channel)}
                </Badge>
              )}
              <span className="text-xs">opened {timeAgo(ticket.openedAt)}</span>
            </DialogDescription>
          )}
        </DialogHeader>

        {loading || !ticket ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <ScrollArea className="flex-1 pr-2 -mr-2">
            <div className="space-y-4">
              {/* Description */}
              {ticket.description && (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Description</div>
                  <div className="text-sm whitespace-pre-wrap rounded-md bg-secondary/30 p-3">
                    {ticket.description}
                  </div>
                </div>
              )}

              {/* Source message */}
              {ticket.sourceMessage && (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1.5">
                    <MessageCircle className="w-3.5 h-3.5" /> Source Message
                  </div>
                  <div className="text-sm rounded-md border p-3 bg-background">
                    <div className="text-xs text-muted-foreground mb-1 flex items-center gap-2">
                      <Badge variant="secondary" className="text-[10px]">{ticket.sourceMessage.role}</Badge>
                      <span>{timeAgo(ticket.sourceMessage.createdAt)}</span>
                    </div>
                    <div className="whitespace-pre-wrap">{ticket.sourceMessage.content}</div>
                  </div>
                </div>
              )}

              {/* Contact + Conversation */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ticket.contact && (
                  <div>
                    <div className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1.5">
                      <UserIcon className="w-3.5 h-3.5" /> Contact
                    </div>
                    <div className="text-sm rounded-md border p-3 space-y-1">
                      {ticket.contact.name && <div className="font-medium">{ticket.contact.name}</div>}
                      {ticket.contact.phone && <div className="text-xs text-muted-foreground">{ticket.contact.phone}</div>}
                      {ticket.contact.email && <div className="text-xs text-muted-foreground">{ticket.contact.email}</div>}
                      {ticket.contact.handle && <div className="text-xs text-muted-foreground">@{ticket.contact.handle}</div>}
                      {!ticket.contact.name && !ticket.contact.phone && !ticket.contact.email && !ticket.contact.handle && (
                        <div className="text-xs text-muted-foreground italic">No contact details</div>
                      )}
                    </div>
                  </div>
                )}
                {ticket.conversation && (
                  <div>
                    <div className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1.5">
                      <MessageCircle className="w-3.5 h-3.5" /> Conversation
                    </div>
                    <div className="text-sm rounded-md border p-3 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <ChannelIcon channel={ticket.conversation.channel} className="w-4 h-4" />
                        <span className="text-xs">{channelLabel(ticket.conversation.channel)}</span>
                      </div>
                      <div className="text-xs text-muted-foreground">{ticket.conversation.messageCount} messages</div>
                      <div className="text-xs text-muted-foreground">last activity {timeAgo(ticket.conversation.lastMessageAt)}</div>
                    </div>
                  </div>
                )}
              </div>

              {/* Assignment + Priority controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Assignee</div>
                  <div className="flex items-center gap-2">
                    {assignee ? (
                      <Avatar className="w-7 h-7">
                        <AvatarFallback className="text-[10px] bg-brand/10 text-brand">
                          {initials(assignee.name || assignee.email)}
                        </AvatarFallback>
                      </Avatar>
                    ) : (
                      <div className="w-7 h-7 rounded-full bg-secondary flex items-center justify-center">
                        <UserIcon className="w-3.5 h-3.5 text-muted-foreground" />
                      </div>
                    )}
                    <Select value={assigneeId} onValueChange={(v) => {
                      setAssigneeId(v)
                      onLifecycle(ticket.id, "assign", { assigneeId: v || null })
                    }}>
                      <SelectTrigger className="h-8 text-xs flex-1">
                        <SelectValue placeholder="Unassigned" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">Unassigned</SelectItem>
                        <SelectItem value={myUserId}>Me ({me_label(teammates, myUserId)})</SelectItem>
                        {teammates
                          .filter((t) => t.isActive && t.id !== myUserId)
                          .map((t) => (
                            <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Priority</div>
                  <Select
                    value={priority}
                    onValueChange={(v) => {
                      setPriority(v)
                      onPatch(ticket.id, { priority: v })
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="urgent">Urgent</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Lifecycle action buttons */}
              <div className="flex flex-wrap gap-2 pt-1">
                {ticket.status !== "resolved" && ticket.status !== "closed" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onLifecycle(ticket.id, "resolve")}
                    disabled={actionLoading === `${ticket.id}:resolve`}
                  >
                    {actionLoading === `${ticket.id}:resolve` ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />}
                    Resolve
                  </Button>
                )}
                {(ticket.status === "resolved" || ticket.status === "open" || ticket.status === "in_progress") && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onLifecycle(ticket.id, "close")}
                    disabled={actionLoading === `${ticket.id}:close`}
                  >
                    {actionLoading === `${ticket.id}:close` ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <CheckCheck className="w-3.5 h-3.5 mr-1.5" />}
                    Close
                  </Button>
                )}
                {(ticket.status === "resolved" || ticket.status === "closed") && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onLifecycle(ticket.id, "reopen")}
                    disabled={actionLoading === `${ticket.id}:reopen`}
                  >
                    {actionLoading === `${ticket.id}:reopen` ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 mr-1.5" />}
                    Reopen
                  </Button>
                )}
              </div>

              {/* Custom fields editor */}
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1.5">
                  <Edit3 className="w-3.5 h-3.5" /> Custom Fields
                </div>
                <CustomFieldsEditor
                  value={customFields}
                  onChange={(v) => {
                    setCustomFields(v)
                    onPatch(ticket.id, { customFields: v })
                  }}
                />
              </div>

              {/* Tags editor */}
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5" /> Tags
                </div>
                <TagsEditor
                  value={tags}
                  onChange={(v) => {
                    setTags(v)
                    onPatch(ticket.id, { tags: v })
                  }}
                />
              </div>

              {/* Event timeline */}
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" /> Activity Timeline
                </div>
                <EventTimeline events={ticket.events} />
              </div>
            </div>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  )
}

function me_label(teammates: Teammate[], myUserId: string): string {
  const me = teammates.find((t) => t.id === myUserId)
  return me?.name || me?.email || "me"
}

// ─── Create-from-message dialog ─────────────────────────────────────────────

function CreateFromMessageDialog({
  open, onOpenChange, onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreated: () => Promise<void>
}) {
  const [conversations, setConversations] = useState<ConversationListItem[]>([])
  const [convLoading, setConvLoading] = useState(false)
  const [selectedConv, setSelectedConv] = useState<string>("")
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [msgLoading, setMsgLoading] = useState(false)
  const [selectedMsg, setSelectedMsg] = useState<string>("")
  const [title, setTitle] = useState("")
  const [priority, setPriority] = useState<string>("medium")
  const [submitting, setSubmitting] = useState(false)

  // Reset state on close
  useEffect(() => {
    if (!open) {
      setSelectedConv("")
      setSelectedMsg("")
      setTitle("")
      setPriority("medium")
      setMessages([])
      setConversations([])
    }
  }, [open])

  // Load conversations when dialog opens
  useEffect(() => {
    if (!open) return
    setConvLoading(true)
    api.get<{ conversations: ConversationListItem[] }>("/api/v1/conversations?pageSize=50")
      .then((d) => setConversations(d.conversations || []))
      .catch((err: any) => toast.error(err.message || "Failed to load conversations"))
      .finally(() => setConvLoading(false))
  }, [open])

  // Load messages when a conversation is selected
  useEffect(() => {
    if (!selectedConv) {
      setMessages([])
      return
    }
    setMsgLoading(true)
    setSelectedMsg("")
    api.get<{ conversation: { messages: ConversationMessage[] } }>(`/api/v1/conversations/${selectedConv}`)
      .then((d) => setMessages(d.conversation?.messages || []))
      .catch((err: any) => toast.error(err.message || "Failed to load messages"))
      .finally(() => setMsgLoading(false))
  }, [selectedConv])

  const selectedMessage = messages.find((m) => m.id === selectedMsg)

  const submit = async () => {
    if (!selectedMsg) {
      toast.error("Pick a message first")
      return
    }
    setSubmitting(true)
    try {
      const body: Record<string, unknown> = { messageId: selectedMsg }
      if (title.trim()) body.title = title.trim()
      if (priority) body.priority = priority
      await api.post<{ ticket: Ticket }>("/api/v1/tickets/from-message", body)
      toast.success("Ticket created from message")
      onOpenChange(false)
      await onCreated()
    } catch (err: any) {
      toast.error(err.message || "Failed to create ticket")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquarePlus className="w-4 h-4 text-brand" /> Create Ticket from Message
          </DialogTitle>
          <DialogDescription>
            Pick a conversation, then pick the specific message that should become the ticket.
            The ticket inherits the conversation's channel + contact automatically.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="flex-1 -mx-1 px-1">
          <div className="space-y-3 pr-2">
            {/* Step 1: Conversation picker */}
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1.5">1. Pick a conversation</div>
              {convLoading ? (
                <div className="flex items-center justify-center py-6">
                  <Loader2 className="w-4 h-4 animate-spin" />
                </div>
              ) : conversations.length === 0 ? (
                <div className="text-sm text-muted-foreground py-6 text-center">
                  No conversations yet. Conversations appear once customers message the chatbot.
                </div>
              ) : (
                <Select value={selectedConv} onValueChange={setSelectedConv}>
                  <SelectTrigger className="h-9 text-sm">
                    <SelectValue placeholder="Select a conversation" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {conversations.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        <div className="flex items-center gap-2 min-w-0">
                          <ChannelIcon channel={c.channel} className="w-5 h-5" />
                          <span className="text-xs truncate flex-1">
                            {c.preview || "(no preview)"}
                          </span>
                          <span className="text-xs text-muted-foreground shrink-0">{timeAgo(c.lastMessageAt)}</span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Step 2: Message picker */}
            {selectedConv && (
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-1.5">2. Pick the message</div>
                {msgLoading ? (
                  <div className="flex items-center justify-center py-6">
                    <Loader2 className="w-4 h-4 animate-spin" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="text-sm text-muted-foreground py-6 text-center">No messages in this conversation.</div>
                ) : (
                  <div className="border rounded-md max-h-60 overflow-y-auto scroll-thin divide-y">
                    {messages.map((m) => {
                      const isSel = selectedMsg === m.id
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelectedMsg(m.id)}
                          className={cn(
                            "w-full text-left p-2 hover:bg-accent/50 transition-colors flex gap-2 items-start",
                            isSel && "bg-brand/10"
                          )}
                        >
                          <div className={cn(
                            "flex items-center justify-center w-4 h-4 rounded-full border shrink-0 mt-0.5",
                            isSel ? "bg-brand border-brand text-brand-foreground" : "border-muted-foreground/30"
                          )}>
                            {isSel && <Check className="w-3 h-3" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 mb-0.5">
                              <Badge variant="secondary" className="text-[10px]">{m.role}</Badge>
                              <span className="text-[10px] text-muted-foreground">{timeAgo(m.createdAt)}</span>
                            </div>
                            <div className="text-xs line-clamp-2 whitespace-pre-wrap break-words">{m.content}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Step 3: Title + Priority (optional) */}
            {selectedMsg && (
              <div className="space-y-3">
                <div>
                  <UILabel className="text-xs font-medium">Ticket title (optional)</UILabel>
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={selectedMessage ? titleFromContent(selectedMessage.content) : "Defaults to the message content"}
                    className="mt-1 h-9 text-sm"
                  />
                </div>
                <div>
                  <UILabel className="text-xs font-medium">Priority</UILabel>
                  <Select value={priority} onValueChange={setPriority}>
                    <SelectTrigger className="h-9 text-sm mt-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="urgent">Urgent</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>
        </ScrollArea>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!selectedMsg || submitting}>
            {submitting ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}
            Create Ticket
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function titleFromContent(content: string): string {
  const firstLine = content.split("\n")[0] || ""
  if (firstLine.length <= 80) return firstLine
  return firstLine.slice(0, 77) + "…"
}

// ─── Create manual ticket dialog ────────────────────────────────────────────

function CreateManualTicketDialog({
  open, onOpenChange, onCreated,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onCreated: () => Promise<void>
}) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [priority, setPriority] = useState<string>("medium")
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) {
      setTitle("")
      setDescription("")
      setPriority("medium")
    }
  }, [open])

  const submit = async () => {
    if (!title.trim()) {
      toast.error("Title is required")
      return
    }
    setSubmitting(true)
    try {
      await api.post<{ ticket: Ticket }>("/api/v1/tickets", {
        title: title.trim(),
        description: description.trim() || null,
        priority,
        sourceType: "manual",
      })
      toast.success("Ticket created")
      onOpenChange(false)
      await onCreated()
    } catch (err: any) {
      toast.error(err.message || "Failed to create ticket")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-brand" /> New Ticket
          </DialogTitle>
          <DialogDescription>
            Create a ticket manually. Source will be marked as “Manual”.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <UILabel className="text-xs font-medium">Title</UILabel>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short summary of the issue"
              className="mt-1 h-9 text-sm"
            />
          </div>
          <div>
            <UILabel className="text-xs font-medium">Description</UILabel>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Detailed description (optional)"
              className="mt-1 text-sm min-h-[100px]"
            />
          </div>
          <div>
            <UILabel className="text-xs font-medium">Priority</UILabel>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger className="h-9 text-sm mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="urgent">Urgent</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Cancel</Button>
          <Button onClick={submit} disabled={submitting}>
            {submitting ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Tasks panel ─────────────────────────────────────────────────────────────

function TasksPanel({ me }: { me: MeResponse }) {
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [teammates, setTeammates] = useState<Teammate[]>([])
  const [loading, setLoading] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [createOpen, setCreateOpen] = useState(false)
  const [editTask, setEditTask] = useState<TaskItem | null>(null)
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  const loadTasks = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ pageSize: "100" })
      if (statusFilter !== "all") params.set("status", statusFilter)
      const d = await api.get<{ tasks: TaskItem[]; total: number }>(`/api/v1/tasks?${params}`)
      setTasks(d.tasks || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load tasks")
      setTasks([])
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => { loadTasks() }, [loadTasks])

  useEffect(() => {
    (async () => {
      try {
        const d = await api.get<{ teammates: Teammate[] }>("/api/v1/team")
        setTeammates(d.teammates || [])
      } catch { /* ignore */ }
    })()
  }, [])

  const completeTask = async (id: string) => {
    setActionLoading(`${id}:complete`)
    try {
      await api.post(`/api/v1/tasks/${id}/complete`)
      toast.success("Task completed")
      await loadTasks()
    } catch (err: any) {
      toast.error(err.message || "Failed to complete task")
    } finally {
      setActionLoading(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <ListTodo className="w-5 h-5 text-brand" /> Tasks
          {tasks.length > 0 && (
            <Badge variant="secondary" className="ml-1 text-xs">{tasks.length}</Badge>
          )}
        </h2>
        <div className="flex items-center gap-2">
          <SelectFilter
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "All Statuses" },
              { value: "open", label: "Open" },
              { value: "in_progress", label: "In Progress" },
              { value: "completed", label: "Completed" },
              { value: "cancelled", label: "Cancelled" },
            ]}
          />
          <Button variant="outline" size="sm" onClick={loadTasks} disabled={loading}>
            <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="w-3.5 h-3.5 mr-1.5" /> Create Task
          </Button>
        </div>
      </div>

      {/* Task list */}
      <Card>
        <CardContent className="p-0">
          {loading && tasks.length === 0 ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
            </div>
          ) : tasks.length === 0 ? (
            <EmptyState
              Icon={ListTodo}
              title="No tasks"
              description="Tasks are lightweight standalone to-dos. Create one to track follow-ups, reminders, or small action items."
              actionLabel="Create Task"
              onAction={() => setCreateOpen(true)}
            />
          ) : (
            <div className="divide-y max-h-[60vh] overflow-y-auto scroll-thin">
              {tasks.map((task) => {
                const assignee = teammates.find((m) => m.id === task.assignedTo) || null
                const isCompleted = task.status === "completed"
                const isCancelled = task.status === "cancelled"
                const overdue = task.dueDate && !isCompleted && !isCancelled && new Date(task.dueDate).getTime() < Date.now()
                return (
                  <div
                    key={task.id}
                    className={cn(
                      "flex items-start gap-2 px-4 py-3 hover:bg-accent/30 transition-colors cursor-pointer",
                      (isCompleted || isCancelled) && "opacity-60"
                    )}
                    onClick={() => setEditTask(task)}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (!isCompleted) completeTask(task.id)
                      }}
                      disabled={isCompleted || actionLoading === `${task.id}:complete`}
                      aria-label={isCompleted ? "Completed" : "Mark complete"}
                      className={cn(
                        "mt-0.5 flex items-center justify-center w-5 h-5 rounded-md border shrink-0 transition-colors",
                        isCompleted
                          ? "bg-emerald-500 border-emerald-500 text-white"
                          : "border-muted-foreground/30 hover:border-brand hover:bg-brand/10"
                      )}
                    >
                      {actionLoading === `${task.id}:complete` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : isCompleted ? (
                        <Check className="w-3 h-3" />
                      ) : null}
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className={cn(
                          "text-sm font-medium",
                          isCompleted && "line-through text-muted-foreground"
                        )}>
                          {task.title}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <TaskStatusBadge status={task.status} />
                          <TaskPriorityBadge priority={task.priority} />
                        </div>
                      </div>
                      {task.description && (
                        <div className="text-xs text-muted-foreground mt-1 line-clamp-2">{task.description}</div>
                      )}
                      <div className="flex items-center gap-2 text-xs text-muted-foreground mt-1.5 flex-wrap">
                        {assignee && (
                          <div className="flex items-center gap-1">
                            <Avatar className="w-4 h-4">
                              <AvatarFallback className="text-[8px] bg-brand/10 text-brand">
                                {initials(assignee.name || assignee.email)}
                              </AvatarFallback>
                            </Avatar>
                            <span>{assignee.name || assignee.email}</span>
                          </div>
                        )}
                        {task.dueDate && (
                          <div className={cn("flex items-center gap-1", overdue && "text-red-600 font-medium")}>
                            <Calendar className="w-3 h-3" />
                            <span>{new Date(task.dueDate).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                            {overdue && <span className="text-[10px]">(overdue)</span>}
                          </div>
                        )}
                        <span>•</span>
                        <span>{timeAgo(task.createdAt)}</span>
                      </div>
                    </div>
                    <Edit3 className="w-3.5 h-3.5 text-muted-foreground/60 shrink-0 mt-1" />
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create task dialog */}
      <TaskDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        teammates={teammates}
        myUserId={me.user.id}
        onSaved={loadTasks}
      />

      {/* Edit task dialog */}
      <TaskDialog
        open={!!editTask}
        onOpenChange={(v) => { if (!v) setEditTask(null) }}
        existing={editTask}
        teammates={teammates}
        myUserId={me.user.id}
        onSaved={loadTasks}
      />
    </div>
  )
}

// ─── Task create/edit dialog ────────────────────────────────────────────────

function TaskDialog({
  open, onOpenChange, existing, teammates, myUserId, onSaved,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  existing?: TaskItem | null
  teammates: Teammate[]
  myUserId: string
  onSaved: () => void
}) {
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [assignedTo, setAssignedTo] = useState<string>("")
  const [dueDate, setDueDate] = useState<string>("")
  const [priority, setPriority] = useState<string>("medium")
  const [status, setStatus] = useState<string>("open")
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (existing) {
      setTitle(existing.title)
      setDescription(existing.description || "")
      setAssignedTo(existing.assignedTo || "")
      setDueDate(existing.dueDate ? existing.dueDate.split("T")[0] : "")
      setPriority(existing.priority || "medium")
      setStatus(existing.status || "open")
    } else if (open) {
      setTitle("")
      setDescription("")
      setAssignedTo("")
      setDueDate("")
      setPriority("medium")
      setStatus("open")
    }
  }, [existing, open])

  const isEdit = !!existing

  const submit = async () => {
    if (!title.trim()) {
      toast.error("Title is required")
      return
    }
    setSubmitting(true)
    try {
      const body: Record<string, unknown> = {
        title: title.trim(),
        description: description.trim() || null,
        assignedTo: assignedTo || null,
        dueDate: dueDate ? new Date(dueDate).toISOString() : null,
        priority,
      }
      if (isEdit) {
        body.status = status
        await api.patch(`/api/v1/tasks/${existing!.id}`, body)
        toast.success("Task updated")
      } else {
        await api.post("/api/v1/tasks", body)
        toast.success("Task created")
      }
      onOpenChange(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message || `Failed to ${isEdit ? "update" : "create"} task`)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isEdit ? <Edit3 className="w-4 h-4 text-brand" /> : <Plus className="w-4 h-4 text-brand" />}
            {isEdit ? "Edit Task" : "Create Task"}
          </DialogTitle>
          <DialogDescription>
            {isEdit ? "Update the task details below." : "A lightweight to-do. Optionally link it to an assignee or due date."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div>
            <UILabel className="text-xs font-medium">Title</UILabel>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs to be done?"
              className="mt-1 h-9 text-sm"
            />
          </div>
          <div>
            <UILabel className="text-xs font-medium">Description (optional)</UILabel>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="More details…"
              className="mt-1 text-sm min-h-[80px]"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <UILabel className="text-xs font-medium">Assignee</UILabel>
              <Select value={assignedTo} onValueChange={setAssignedTo}>
                <SelectTrigger className="h-9 text-sm mt-1">
                  <SelectValue placeholder="Unassigned" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Unassigned</SelectItem>
                  <SelectItem value={myUserId}>Me</SelectItem>
                  {teammates
                    .filter((t) => t.isActive && t.id !== myUserId)
                    .map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <UILabel className="text-xs font-medium">Due date</UILabel>
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1 h-9 text-sm"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <UILabel className="text-xs font-medium">Priority</UILabel>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger className="h-9 text-sm mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {isEdit && (
              <div>
                <UILabel className="text-xs font-medium">Status</UILabel>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger className="h-9 text-sm mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="in_progress">In Progress</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Cancel</Button>
          <Button onClick={submit} disabled={submitting}>
            {submitting ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}
            {isEdit ? "Save" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
