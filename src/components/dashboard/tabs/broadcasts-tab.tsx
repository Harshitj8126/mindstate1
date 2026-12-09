"use client"

/**
 * BroadcastsTab — Phase 7 Broadcasts & Safety UI.
 *
 * Consolidates:
 *   - Channel Health (status / restriction / new-number / daily counters)
 *   - Broadcast list (draft → approved → sending → sent with Phase 7 badges +
 *     Stop / Retry Failed / Duplicate / View Log actions)
 *   - New Broadcast compose dialog (template + recipient list + personalization
 *     + scheduling + recurring + channel selector + opt-out prompt)
 *   - Broadcast Log dialog (per-recipient audit + summary + retry / stop)
 *   - Templates manager (CRUD)
 *   - Recipient Lists manager (CRUD with contact picker)
 *   - Opt-out manager (list + manual add + remove)
 *
 * NO businessType gate — works for every tenant.
 * NO indigo / blue — uses bg-brand / text-brand / amber / emerald / rose tailwind
 * tokens only.
 */

import { useEffect, useState, useCallback, useMemo } from "react"
import {
  Send, Megaphone, Plus, Sparkles, Check, X, Eye, Clock, Users,
  Bot, AlertCircle, CheckCircle2, XCircle, Loader2, Repeat, StopCircle,
  Copy, RotateCcw, ListChecks, ShieldCheck, ShieldAlert, Shield, Ban,
  MessageSquare, FileText, Contact, Trash2, UserPlus, RefreshCw,
  ChevronRight, Globe, Smartphone, Instagram as InstagramIcon,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
  DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Checkbox } from "@/components/ui/checkbox"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Shared types ────────────────────────────────────────────────────────────

interface BroadcastV2 {
  id: string
  name: string
  message: string
  channel: string
  status: string
  audienceType: string
  audienceFilter: string | null
  recipientCount: number
  sentCount: number
  failedCount: number
  deliveredCount?: number
  scheduledAt: string | null
  sentAt: string | null
  aiGenerated: boolean
  createdAt: string
  isRecurring?: boolean
  recurringPattern?: string | null
  recurringEndDate?: string | null
  personalized?: boolean
  optOutPromptShown?: boolean
  isStopped?: boolean
  stoppedAt?: string | null
  templateId?: string | null
  recipientListId?: string | null
  connectedChannelId?: string | null
  lastRecurringSentAt?: string | null
  approvedBy?: string | null
  approvedAt?: string | null
  _count?: { recipients: number }
}

interface LogRecipient {
  id: string
  phone: string
  name: string | null
  status: string
  sentAt: string | null
  error: string | null
}

interface BroadcastLog {
  broadcastId: string
  name: string
  status: string
  channel: string
  recipientCount: number
  sentCount: number
  failedCount: number
  deliveredCount: number
  isStopped: boolean
  stoppedAt: string | null
  recipients: LogRecipient[]
}

interface Template {
  id: string
  name: string
  content: string
  channel: string | null
  updatedAt: string
}

interface RecipientList {
  id: string
  name: string
  description: string | null
  recipientIds: string  // JSON-encoded array
  updatedAt: string
}

interface OptOut {
  id: string
  phone: string | null
  channel: string
  optOutPhrase: string | null
  contactId: string | null
  createdAt: string
}

interface ChannelHealth {
  id: string
  tenantId: string
  connectedChannelId: string
  isRestricted: boolean
  restrictionType: string | null
  restrictionDetail: string | null
  expectedLiftTime: string | null
  detectedAt: string | null
  sendsToday: number
  newContactsToday: number
  lastResetAt: string
  connectedSince: string
  isNewNumber: boolean
  dailySendCap: number
  newContactCap: number
  newNumberDaysThreshold: number
  newNumberDailyCap: number
  newNumberNewContactCap: number
}

interface ConnectedChannel {
  id: string
  type: string  // whatsapp_qr | instagram | website
  status: string  // not_connected | connecting | connected | needs_attention
  label: string | null
  phoneNumber: string | null
  accountUsername: string | null
}

interface ContactListItem {
  id: string
  name: string | null
  phone: string | null
  email?: string | null
}

// ─── Status meta ────────────────────────────────────────────────────────────

const STATUS_META: Record<string, { label: string; color: string; icon: any }> = {
  draft: { label: "Draft", color: "bg-gray-200 text-gray-700", icon: Sparkles },
  pending_approval: { label: "Pending Approval", color: "bg-amber-100 text-amber-800", icon: AlertCircle },
  approved: { label: "Approved", color: "bg-emerald-100 text-emerald-800", icon: CheckCircle2 },
  scheduled: { label: "Scheduled", color: "bg-amber-100 text-amber-800", icon: Clock },
  sending: { label: "Sending", color: "bg-purple-100 text-purple-800", icon: Loader2 },
  sent: { label: "Sent", color: "bg-emerald-100 text-emerald-800", icon: CheckCircle2 },
  failed: { label: "Failed", color: "bg-rose-100 text-rose-700", icon: XCircle },
  cancelled: { label: "Cancelled", color: "bg-gray-100 text-gray-500", icon: XCircle },
}

const AUDIENCE_LABELS: Record<string, string> = {
  all: "All opted-in customers",
  segment: "Customer segment",
  individuals: "Specific phone numbers",
}

const RESTRICTION_LABELS: Record<string, string> = {
  new_chat_lock: "New chat lock",
  new_chat_quota: "New chat quota exceeded",
  rate_limit: "Rate limit",
  none: "—",
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function includesOptOutPrompt(message: string): boolean {
  const lower = (message || "").toLowerCase()
  return (
    lower.includes("stop") ||
    lower.includes("unsubscribe") ||
    lower.includes("opt out") ||
    lower.includes("opt-out") ||
    lower.includes("नाकार") ||
    lower.includes("बंद करो")
  )
}

function channelTypeLabel(type: string): string {
  if (type === "whatsapp_qr") return "WhatsApp"
  if (type === "instagram") return "Instagram"
  if (type === "website") return "Website"
  return type
}

function ChannelTypeIcon({ type, className }: { type: string; className?: string }) {
  if (type === "whatsapp_qr") return <Smartphone className={className} />
  if (type === "instagram") return <InstagramIcon className={className} />
  if (type === "website") return <Globe className={className} />
  return <MessageSquare className={className} />
}

function channelLabel(ch: ConnectedChannel): string {
  if (ch.label) return ch.label
  if (ch.phoneNumber) return ch.phoneNumber
  if (ch.accountUsername) return `@${ch.accountUsername}`
  return channelTypeLabel(ch.type)
}

function mapChannelForBroadcast(ch: ConnectedChannel): string {
  if (ch.type === "whatsapp_qr") return "whatsapp"
  return ch.type  // instagram | website
}

function fmtDateShort(d: string | null): string {
  if (!d) return ""
  try {
    return new Date(d).toLocaleString("en-IN", {
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    })
  } catch {
    return ""
  }
}

function fmtDateOnly(d: string | null): string {
  if (!d) return ""
  try {
    return new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
  } catch {
    return ""
  }
}

function daysSince(d: string | null): number {
  if (!d) return 0
  return Math.floor((Date.now() - new Date(d).getTime()) / 86400000)
}

function daysUntil(d: string | null): number {
  if (!d) return 0
  return Math.max(0, Math.ceil((new Date(d).getTime() - Date.now()) / 86400000))
}

function parseRecipientIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.map((x) => String(x))
  } catch {
    return []
  }
  return []
}

// ─── Main Tab ────────────────────────────────────────────────────────────────
export function BroadcastsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [broadcasts, setBroadcasts] = useState<BroadcastV2[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string>("all")
  const [logId, setLogId] = useState<string | null>(null)
  const [section, setSection] = useState<string>("broadcasts")

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ broadcasts: BroadcastV2[] }>("/api/v1/broadcasts/v2?limit=100")
      .then((d) => setBroadcasts(d.broadcasts || []))
      .catch(() => setBroadcasts([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = useMemo(
    () => (filter === "all" ? broadcasts : broadcasts.filter((b) => b.status === filter)),
    [broadcasts, filter],
  )

  const stats = {
    total: broadcasts.length,
    pending: broadcasts.filter((b) => b.status === "pending_approval").length,
    approved: broadcasts.filter((b) => b.status === "approved").length,
    sent: broadcasts.filter((b) => b.status === "sent").length,
    sending: broadcasts.filter((b) => b.status === "sending").length,
    drafts: broadcasts.filter((b) => b.status === "draft").length,
  }

  const handleApprove = async (id: string) => {
    try {
      const res = await api.patch<{ broadcast: BroadcastV2; recipientCount: number }>(
        `/api/v1/broadcasts/v2/${id}`,
        { action: "approve" },
      )
      toast.success(`Approved — ${res.recipientCount} recipients queued`)
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const handleExecute = async (id: string) => {
    try {
      const res = await api.patch<{ sent: number; failed: number; total: number; blocked?: number; stopped?: boolean }>(
        `/api/v1/broadcasts/v2/${id}`,
        { action: "execute" },
      )
      toast.success(`Sent: ${res.sent} delivered, ${res.failed} failed${res.blocked ? `, ${res.blocked} blocked` : ""}`)
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const handleStop = async (id: string) => {
    try {
      await api.post(`/api/v1/broadcasts/v2/${id}/stop`, {})
      toast.success("Stop signal sent — sends will halt before the next recipient")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const handleRetryFailed = async (id: string) => {
    try {
      const res = await api.post<{ newBroadcastId: string; retriedCount: number }>(
        `/api/v1/broadcasts/v2/${id}/retry-failed`,
        {},
      )
      toast.success(`Created retry broadcast with ${res.retriedCount} recipient(s) — approve to send`)
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  const handleDuplicate = async (id: string) => {
    try {
      const res = await api.post<{ newBroadcastId: string }>(`/api/v1/broadcasts/v2/${id}/duplicate`, {})
      toast.success("Broadcast duplicated as a new draft — edit and resend")
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  return (
    <div className="space-y-5">
      {/* Channel Health — at the top of the broadcasts tab */}
      <ChannelHealthSection />

      {/* Sub-tabs for the broadcasts/manager areas */}
      <Tabs value={section} onValueChange={setSection}>
        <div className="-mx-4 px-4 md:mx-0 md:px-0 sticky top-16 z-10 bg-background/95 backdrop-blur-md md:static md:top-auto md:bg-transparent md:backdrop-blur-none py-2 md:py-0">
          <TabsList
            aria-label="Broadcasts sub-sections"
            className="flex w-full md:w-auto md:inline-flex overflow-x-auto scroll-thin rounded-lg bg-muted/60 p-1 h-auto"
          >
            <TabsTrigger value="broadcasts" className="flex-1 md:flex-none min-h-[40px] text-xs sm:text-sm">
              <Megaphone className="w-3.5 h-3.5 mr-1.5" /> Broadcasts
            </TabsTrigger>
            <TabsTrigger value="templates" className="flex-1 md:flex-none min-h-[40px] text-xs sm:text-sm">
              <FileText className="w-3.5 h-3.5 mr-1.5" /> Templates
            </TabsTrigger>
            <TabsTrigger value="lists" className="flex-1 md:flex-none min-h-[40px] text-xs sm:text-sm">
              <ListChecks className="w-3.5 h-3.5 mr-1.5" /> Recipient Lists
            </TabsTrigger>
            <TabsTrigger value="optouts" className="flex-1 md:flex-none min-h-[40px] text-xs sm:text-sm">
              <Ban className="w-3.5 h-3.5 mr-1.5" /> Opt-Outs
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Broadcasts section */}
        <TabsContent value="broadcasts" className="space-y-5 mt-4">
          {/* Header */}
          <Card className="border-brand/30 bg-brand/5">
            <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
                  <Megaphone className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-medium">WhatsApp Broadcasts</div>
                  <div className="text-sm text-muted-foreground">Send festival greetings, daily specials, and promos. AI drafts the copy, you approve. Safe-send guards every send.</div>
                </div>
              </div>
              <NewBroadcastDialog
                onCreated={() => { load(); onRefresh() }}
                trigger={<Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> New Broadcast</Button>}
              />
            </CardContent>
          </Card>

          {/* Stat cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <StatCard label="Total Broadcasts" value={stats.total} icon={Megaphone} accent />
            <StatCard label="Pending Approval" value={stats.pending} icon={AlertCircle} />
            <StatCard label="Approved (Ready)" value={stats.approved} icon={CheckCircle2} />
            <StatCard label="Sent" value={stats.sent} icon={Send} />
          </div>

          {/* Filter chips */}
          <div className="flex flex-wrap items-center gap-2">
            <FilterChip label="All" value="all" current={filter} onChange={setFilter} count={stats.total} />
            <FilterChip label="Pending" value="pending_approval" current={filter} onChange={setFilter} count={stats.pending} />
            <FilterChip label="Approved" value="approved" current={filter} onChange={setFilter} count={stats.approved} />
            <FilterChip label="Sending" value="sending" current={filter} onChange={setFilter} count={stats.sending} />
            <FilterChip label="Sent" value="sent" current={filter} onChange={setFilter} count={stats.sent} />
            <FilterChip label="Drafts" value="draft" current={filter} onChange={setFilter} count={stats.drafts} />
          </div>

          {/* Broadcast list */}
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading broadcasts…</div>
          ) : filtered.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <Megaphone className="w-10 h-10 mx-auto mb-2 opacity-30" />
                <div className="font-medium text-sm">No broadcasts yet</div>
                <div className="text-xs text-muted-foreground mt-1">Click “New Broadcast” above to send your first WhatsApp campaign. The AI will draft the message for you.</div>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-3">
              {filtered.map((b) => (
                <BroadcastRow
                  key={b.id}
                  b={b}
                  onApprove={handleApprove}
                  onExecute={handleExecute}
                  onStop={handleStop}
                  onRetryFailed={handleRetryFailed}
                  onDuplicate={handleDuplicate}
                  onViewLog={(id) => setLogId(id)}
                />
              ))}
            </div>
          )}
        </TabsContent>

        {/* Templates section */}
        <TabsContent value="templates" className="mt-4">
          <TemplatesSection onChanged={() => { load(); onRefresh() }} />
        </TabsContent>

        {/* Recipient Lists section */}
        <TabsContent value="lists" className="mt-4">
          <RecipientListsSection onChanged={() => { load(); onRefresh() }} />
        </TabsContent>

        {/* Opt-outs section */}
        <TabsContent value="optouts" className="mt-4">
          <OptOutsSection onChanged={() => { load(); onRefresh() }} />
        </TabsContent>
      </Tabs>

      {/* Log dialog (rendered at top-level so any row can open it) */}
      <BroadcastLogDialog
        broadcastId={logId}
        onClose={() => setLogId(null)}
        onChanged={() => { load(); onRefresh() }}
      />
    </div>
  )
}

// ─── Filter Chip ──────────────────────────────────────────────────────────────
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

// ─── Broadcast Row ─────────────────────────────────────────────────────────────
function BroadcastRow({ b, onApprove, onExecute, onStop, onRetryFailed, onDuplicate, onViewLog }: {
  b: BroadcastV2
  onApprove: (id: string) => void
  onExecute: (id: string) => void
  onStop: (id: string) => void
  onRetryFailed: (id: string) => void
  onDuplicate: (id: string) => void
  onViewLog: (id: string) => void
}) {
  const statusMeta = STATUS_META[b.status] || STATUS_META.draft
  const StatusIcon = statusMeta.icon
  const isSending = b.status === "sending"
  const canStop = isSending
  const canRetry = b.status === "sent" && b.failedCount > 0
  const canExecute = b.status === "approved"
  const canApprove = b.status === "pending_approval" || b.status === "draft"
  const total = b.recipientCount || 0
  const completed = b.sentCount + b.failedCount
  const progressPct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0

  return (
    <Card className="hover:shadow-sm transition-shadow">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          <div className={cn("flex items-center justify-center w-9 h-9 rounded-lg shrink-0", b.aiGenerated ? "bg-brand/10 text-brand" : "bg-secondary text-muted-foreground")}>
            {b.aiGenerated ? <Bot className="w-4 h-4" /> : <Megaphone className="w-4 h-4" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-3 mb-1">
              <div className="min-w-0">
                <div className="font-medium text-sm truncate">{b.name}</div>
                <div className="text-xs text-muted-foreground line-clamp-2">{b.message.slice(0, 200)}</div>
              </div>
              <Badge className={cn("text-[10px] shrink-0", statusMeta.color)}>
                <StatusIcon className={cn("w-3 h-3 mr-1", isSending && "animate-spin")} />
                {statusMeta.label}
              </Badge>
            </div>

            <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground mt-2">
              <span className="flex items-center gap-1"><Users className="w-3 h-3" />{AUDIENCE_LABELS[b.audienceType] || b.audienceType}</span>
              <span className="flex items-center gap-1"><Send className="w-3 h-3" />{b.sentCount}/{b.recipientCount} sent</span>
              {b.failedCount > 0 && <span className="flex items-center gap-1 text-rose-600"><XCircle className="w-3 h-3" />{b.failedCount} failed</span>}
              {typeof b.deliveredCount === "number" && b.deliveredCount > 0 && (
                <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-3 h-3" />{b.deliveredCount} delivered</span>
              )}
              {b.aiGenerated && (
                <Badge variant="outline" className="text-[10px]"><Sparkles className="w-3 h-3 mr-1" />AI Drafted</Badge>
              )}
              {b.isRecurring && (
                <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300 bg-amber-50">
                  <Repeat className="w-3 h-3 mr-1" />{b.recurringPattern || "recurring"}
                </Badge>
              )}
              {b.personalized && (
                <Badge variant="outline" className="text-[10px] text-purple-700 border-purple-200 bg-purple-50">
                  <Sparkles className="w-3 h-3 mr-1" />Personalized
                </Badge>
              )}
              {b.isStopped && (
                <Badge variant="outline" className="text-[10px] text-rose-700 border-rose-200 bg-rose-50">
                  <StopCircle className="w-3 h-3 mr-1" />Stopped
                </Badge>
              )}
              {b.scheduledAt && (
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{fmtDateShort(b.scheduledAt)}</span>
              )}
              <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{fmtDateShort(b.createdAt)}</span>
            </div>

            {/* Progress bar for in-flight sends */}
            {(isSending || (b.status === "sent" && total > 1)) && total > 0 && (
              <div className="mt-2">
                <Progress value={progressPct} className="h-1.5" />
                <div className="text-[10px] text-muted-foreground mt-1">
                  {completed}/{total} processed {b.failedCount > 0 && `· ${b.failedCount} failed`}
                </div>
              </div>
            )}

            {/* Action buttons */}
            <div className="flex items-center gap-2 mt-3 flex-wrap">
              {canApprove && (
                <Button size="sm" onClick={() => onApprove(b.id)} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  <Check className="w-3.5 h-3.5 mr-1" /> Approve
                </Button>
              )}
              {canExecute && (
                <Button size="sm" onClick={() => onExecute(b.id)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  <Send className="w-3.5 h-3.5 mr-1" /> Send Now
                </Button>
              )}
              {canStop && (
                <Button size="sm" variant="outline" onClick={() => onStop(b.id)} className="text-rose-700 border-rose-300 hover:bg-rose-50">
                  <StopCircle className="w-3.5 h-3.5 mr-1" /> Stop
                </Button>
              )}
              {canRetry && (
                <Button size="sm" variant="outline" onClick={() => onRetryFailed(b.id)} className="text-amber-700 border-amber-300 hover:bg-amber-50">
                  <RotateCcw className="w-3.5 h-3.5 mr-1" /> Retry Failed ({b.failedCount})
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => onDuplicate(b.id)}>
                <Copy className="w-3.5 h-3.5 mr-1" /> Duplicate
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onViewLog(b.id)}>
                <Eye className="w-3.5 h-3.5 mr-1" /> View Log
              </Button>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Channel Health Section ───────────────────────────────────────────────────
function ChannelHealthSection() {
  const [channels, setChannels] = useState<ConnectedChannel[]>([])
  const [health, setHealth] = useState<ChannelHealth[]>([])
  const [loading, setLoading] = useState(true)
  const [clearing, setClearing] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<{ channels: ConnectedChannel[] }>("/api/v1/channels").catch(() => ({ channels: [] })),
      api.get<{ channels: ChannelHealth[] }>("/api/v1/safe-send/health").catch(() => ({ channels: [] })),
    ]).then(([ch, he]) => {
      setChannels(ch.channels || [])
      setHealth(he.channels || [])
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const healthByChannel = useMemo(() => {
    const map = new Map<string, ChannelHealth>()
    for (const h of health) map.set(h.connectedChannelId, h)
    return map
  }, [health])

  const connected = channels.filter((c) => c.status === "connected")

  const handleClearRestriction = async (channelId: string) => {
    setClearing(channelId)
    try {
      await api.post(`/api/v1/safe-send/health/${channelId}`, { action: "clear_restriction" })
      toast.success("Restriction cleared — sends can resume immediately")
      load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setClearing(null)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="p-4 text-sm text-muted-foreground animate-pulse">
          Loading channel health…
        </CardContent>
      </Card>
    )
  }

  if (connected.length === 0) {
    return (
      <Card className="border-dashed">
        <CardContent className="p-4 flex items-start gap-3">
          <Shield className="w-5 h-5 text-muted-foreground shrink-0 mt-0.5" />
          <div>
            <div className="font-medium text-sm">No connected channels yet</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Connect a WhatsApp, Instagram, or Website channel to start sending broadcasts. Safe-send guards (opt-out, daily caps, new-number mode) activate automatically once a channel is live.
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="border-brand/20">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand" />
            <CardTitle className="text-base">Channel Health & Safe-Send</CardTitle>
          </div>
          <Button size="sm" variant="ghost" onClick={load} className="text-xs">
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
          </Button>
        </div>
        <CardDescription className="text-xs">
          Per-channel sending limits, restriction status, and new-number warmup. Updated nightly by the daily-counter-reset scheduler.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {connected.map((ch) => {
          const h = healthByChannel.get(ch.id)
          return (
            <ChannelHealthRow
              key={ch.id}
              channel={ch}
              health={h}
              clearing={clearing === ch.id}
              onClearRestriction={() => handleClearRestriction(ch.id)}
            />
          )
        })}
      </CardContent>
    </Card>
  )
}

function ChannelHealthRow({ channel, health, clearing, onClearRestriction }: {
  channel: ConnectedChannel
  health: ChannelHealth | undefined
  clearing: boolean
  onClearRestriction: () => void
}) {
  const isRestricted = !!health?.isRestricted
  const isNewNumber = !!health?.isNewNumber
  const restrictedType = health?.restrictionType || null
  const isHealthy = !isRestricted && !isNewNumber

  const dailyCap = isNewNumber
    ? Math.min(health?.dailySendCap ?? 100, health?.newNumberDailyCap ?? 50)
    : health?.dailySendCap ?? 100
  const newContactCap = isNewNumber
    ? Math.min(health?.newContactCap ?? 20, health?.newNumberNewContactCap ?? 10)
    : health?.newContactCap ?? 20

  const sendsToday = health?.sendsToday ?? 0
  const newContactsToday = health?.newContactsToday ?? 0
  const sendPct = dailyCap > 0 ? Math.min(100, Math.round((sendsToday / dailyCap) * 100)) : 0
  const newContactPct = newContactCap > 0 ? Math.min(100, Math.round((newContactsToday / newContactCap) * 100)) : 0

  const newNumberDaysRemaining = isNewNumber && health?.connectedSince
    ? Math.max(0, (health.newNumberDaysThreshold || 30) - daysSince(health.connectedSince))
    : 0

  return (
    <div className="rounded-lg border border-border p-3 bg-background">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-secondary text-foreground shrink-0">
            <ChannelTypeIcon type={channel.type} className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-medium text-sm truncate">{channelLabel(channel)}</div>
            <div className="text-[11px] text-muted-foreground">{channelTypeLabel(channel.type)}</div>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Status pill */}
          {isRestricted && (
            <Badge className="bg-rose-100 text-rose-700 text-[10px] gap-1">
              <ShieldAlert className="w-3 h-3" />
              Restricted · {RESTRICTION_LABELS[restrictedType || "none"] || restrictedType}
            </Badge>
          )}
          {isNewNumber && !isRestricted && (
            <Badge className="bg-amber-100 text-amber-800 text-[10px] gap-1">
              <Sparkles className="w-3 h-3" />
              New number · stricter limits
            </Badge>
          )}
          {isHealthy && (
            <Badge className="bg-emerald-100 text-emerald-700 text-[10px] gap-1">
              <CheckCircle2 className="w-3 h-3" />
              Healthy
            </Badge>
          )}
        </div>
      </div>

      {/* Restriction detail (plain-language) */}
      {isRestricted && (
        <div className="mt-2 rounded-md bg-rose-50 border border-rose-200 p-2 text-[11px] text-rose-700">
          <div className="font-medium mb-0.5">Sending is paused on this channel.</div>
          {health?.restrictionDetail && <div>{health.restrictionDetail}</div>}
          {health?.expectedLiftTime && (
            <div className="mt-0.5">
              Expected to lift automatically {fmtDateShort(health.expectedLiftTime)}
              {daysUntil(health.expectedLiftTime) > 0 && ` (in ~${daysUntil(health.expectedLiftTime)} day${daysUntil(health.expectedLiftTime) === 1 ? "" : "s"})`}.
            </div>
          )}
          <div className="mt-1 text-rose-600">
            Existing conversation replies are still allowed if the restriction is “New chat lock”. Other restrictions block all sends.
          </div>
        </div>
      )}

      {/* New-number warmup detail */}
      {isNewNumber && (
        <div className="mt-2 rounded-md bg-amber-50 border border-amber-200 p-2 text-[11px] text-amber-800">
          <span className="font-medium">New number — stricter limits apply.</span>{" "}
          WhatsApp treats freshly connected numbers more cautiously. Daily cap is {dailyCap}/day (instead of {health?.dailySendCap ?? 100}) and new-contact cap is {newContactCap}/day (instead of {health?.newContactCap ?? 20}).
          {" "}Eases automatically in ~{newNumberDaysRemaining} day{newNumberDaysRemaining === 1 ? "" : "s"}.
        </div>
      )}

      {/* Daily counters */}
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="text-muted-foreground">Daily sends</span>
            <span className="font-medium">
              {sendsToday}/{dailyCap}
              {sendPct >= 80 && <span className="ml-1 text-rose-600">· near cap</span>}
            </span>
          </div>
          <Progress
            value={sendPct}
            className={cn("h-1.5", sendPct >= 80 ? "[&_[role=progressbar]]:bg-rose-500" : "[&_[role=progressbar]]:bg-brand")}
          />
        </div>
        <div>
          <div className="flex items-center justify-between text-[11px] mb-1">
            <span className="text-muted-foreground">New contacts today</span>
            <span className="font-medium">
              {newContactsToday}/{newContactCap}
              {newContactPct >= 80 && <span className="ml-1 text-rose-600">· near cap</span>}
            </span>
          </div>
          <Progress
            value={newContactPct}
            className={cn("h-1.5", newContactPct >= 80 ? "[&_[role=progressbar]]:bg-rose-500" : "[&_[role=progressbar]]:bg-brand")}
          />
        </div>
      </div>

      {/* Footer actions */}
      <div className="mt-3 flex items-center gap-3 flex-wrap text-[11px] text-muted-foreground">
        {health?.connectedSince && (
          <span className="flex items-center gap-1"><Clock className="w-3 h-3" />Connected {fmtDateOnly(health.connectedSince)}</span>
        )}
        {health?.lastResetAt && (
          <span className="flex items-center gap-1"><RefreshCw className="w-3 h-3" />Counters reset {fmtDateShort(health.lastResetAt)}</span>
        )}
        {isRestricted && (
          <Button
            size="sm"
            variant="outline"
            onClick={onClearRestriction}
            disabled={clearing}
            className="ml-auto h-7 text-xs"
          >
            {clearing ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <ShieldCheck className="w-3 h-3 mr-1" />}
            Clear Restriction
          </Button>
        )}
      </div>
    </div>
  )
}

// ─── New Broadcast Dialog (Phase 7 extended) ─────────────────────────────────
function NewBroadcastDialog({ onCreated, trigger }: {
  onCreated: () => void
  trigger: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [message, setMessage] = useState("")
  const [audienceType, setAudienceType] = useState<"all" | "segment" | "individuals" | "list">("all")
  const [segmentName, setSegmentName] = useState("vip")
  const [phones, setPhones] = useState("")

  // Phase 7 selectors
  const [templateId, setTemplateId] = useState<string>("")
  const [templates, setTemplates] = useState<Template[]>([])
  const [recipientListId, setRecipientListId] = useState<string>("")
  const [recipientLists, setRecipientLists] = useState<RecipientList[]>([])
  const [channels, setChannels] = useState<ConnectedChannel[]>([])
  const [connectedChannelId, setConnectedChannelId] = useState<string>("")

  // Personalization
  const [personalized, setPersonalized] = useState(false)

  // Scheduling + recurring
  const [sendMode, setSendMode] = useState<"now" | "schedule">("now")
  const [scheduledAt, setScheduledAt] = useState<string>("")
  const [recurringMode, setRecurringMode] = useState<"one_time" | "recurring">("one_time")
  const [recurringPattern, setRecurringPattern] = useState<"daily" | "weekly" | "monthly">("weekly")
  const [recurringEndDate, setRecurringEndDate] = useState<string>("")

  // AI generator
  const [contentType, setContentType] = useState<"daily_special" | "festival_greeting" | "birthday" | "promo">("promo")
  const [itemName, setItemName] = useState("")
  const [price, setPrice] = useState("")
  const [festivalName, setFestivalName] = useState("")
  const [aiLoading, setAiLoading] = useState(false)

  const [saving, setSaving] = useState(false)

  const showOptOutPrompt = message.trim().length > 0 && !includesOptOutPrompt(message)
  const connectedChannels = channels.filter((c) => c.status === "connected")

  // Load templates + lists + channels once when the dialog opens
  useEffect(() => {
    if (!open) return
    api.get<{ templates: Template[] }>("/api/v1/broadcasts/templates").then((d) => setTemplates(d.templates || [])).catch(() => {})
    api.get<{ recipientLists: RecipientList[] }>("/api/v1/broadcasts/recipient-lists").then((d) => setRecipientLists(d.recipientLists || [])).catch(() => {})
    api.get<{ channels: ConnectedChannel[] }>("/api/v1/channels").then((d) => setChannels(d.channels || [])).catch(() => {})
  }, [open])

  const reset = () => {
    setName(""); setMessage(""); setAudienceType("all"); setSegmentName("vip")
    setPhones(""); setTemplateId(""); setRecipientListId(""); setConnectedChannelId("")
    setPersonalized(false); setSendMode("now"); setScheduledAt("")
    setRecurringMode("one_time"); setRecurringPattern("weekly"); setRecurringEndDate("")
    setItemName(""); setPrice(""); setFestivalName("")
  }

  const handleGenerateAI = async () => {
    setAiLoading(true)
    try {
      const payload: Record<string, any> = {}
      if (contentType === "daily_special") {
        if (itemName) payload.itemName = itemName
        if (price) payload.price = Number(price)
      } else if (contentType === "festival_greeting") {
        if (festivalName) payload.festivalName = festivalName
        payload.offer = "10% off"
        payload.validTill = "Sunday"
      } else if (contentType === "birthday") {
        payload.customerName = "there"
        payload.offer = "free dessert"
      }
      const res = await api.post<{ content: { message: string; variations: string[] } }>(
        "/api/v1/content/generate",
        { contentType, payload },
      )
      setMessage(res.content.message)
      if (!name) {
        const aiName =
          contentType === "daily_special" && itemName ? `${itemName} Special`
          : contentType === "festival_greeting" && festivalName ? `${festivalName} Greeting`
          : "AI-Generated Broadcast"
        setName(aiName)
      }
      toast.success("AI drafted the message — review and edit before sending")
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setAiLoading(false)
    }
  }

  // Apply a template to the message field
  const handleSelectTemplate = (id: string) => {
    setTemplateId(id)
    if (!id) return
    const tpl = templates.find((t) => t.id === id)
    if (tpl) {
      setMessage(tpl.content)
      if (!name) setName(tpl.name)
      toast.info(`Template “${tpl.name}” loaded — message updated`)
    }
  }

  const handleSelectRecipientList = (id: string) => {
    setRecipientListId(id)
    if (id && audienceType !== "list") {
      setAudienceType("list")
    }
  }

  const handleSave = async () => {
    if (!name.trim()) return toast.error("Broadcast name is required")
    if (!message.trim()) return toast.error("Message is required")

    // Determine audience / channel inputs
    const body: any = {
      name,
      message,
      aiGenerated: false,
      personalized,
    }

    // Audience
    if (audienceType === "list") {
      if (!recipientListId) return toast.error("Pick a recipient list")
      body.recipientListId = recipientListId
      body.audienceType = "individuals"  // backend accepts these enums
    } else {
      body.audienceType = audienceType as "all" | "segment" | "individuals"
      if (audienceType === "segment") body.audienceFilter = { segmentName }
      if (audienceType === "individuals") {
        const list = phones.split(/[,\s]+/).map((p) => p.trim()).filter(Boolean)
        if (list.length === 0) return toast.error("Enter at least one phone number")
        body.audienceFilter = { phones: list }
      }
    }

    // Template (optional — only if explicitly chosen)
    if (templateId) body.templateId = templateId

    // Scheduling
    if (sendMode === "schedule") {
      if (!scheduledAt) return toast.error("Pick a date + time for the schedule")
      body.scheduledAt = new Date(scheduledAt).toISOString()
    }

    // Recurring
    if (recurringMode === "recurring") {
      body.isRecurring = true
      body.recurringPattern = recurringPattern
      if (recurringEndDate) body.recurringEndDate = new Date(recurringEndDate).toISOString()
    }

    // Channel
    if (connectedChannelId) {
      body.connectedChannelId = connectedChannelId
      const ch = connectedChannels.find((c) => c.id === connectedChannelId)
      if (ch) body.channel = mapChannelForBroadcast(ch)
    }

    setSaving(true)
    try {
      const res = await api.post<{ broadcast: BroadcastV2; recipientCount: number; optOutPromptShown: boolean }>(
        "/api/v1/broadcasts/v2",
        body,
      )
      let msg = `Broadcast created — ${res.recipientCount} recipient(s). Status: ${res.broadcast.status}. Approve to send.`
      if (!res.optOutPromptShown) {
        msg += " ⚠ Tip: add an opt-out line like ‘Reply STOP to unsubscribe’ to keep your number healthy."
      }
      toast.success(msg)
      reset()
      setOpen(false)
      onCreated()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  // Personalization preview — use "Amit" as the demo name (per spec)
  const previewMessage = useMemo(() => {
    if (!personalized) return message
    return (message || "").replace(/\{\{name\}\}/g, "Amit")
  }, [message, personalized])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>New Broadcast (Phase 7)</DialogTitle>
          <DialogDescription>
            Compose, schedule, and target your broadcast. Safe-send guards (opt-out, daily caps, new-number mode) are applied automatically on every send.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* AI Content Generator */}
          <Card className="border-brand/30 bg-brand/5">
            <CardContent className="p-3 space-y-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-brand" />
                <span className="text-sm font-medium">Generate with AI</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs">Content type</Label>
                  <Select value={contentType} onValueChange={(v: any) => setContentType(v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily_special">Daily Special (restaurant)</SelectItem>
                      <SelectItem value="festival_greeting">Festival Greeting</SelectItem>
                      <SelectItem value="birthday">Birthday Wish</SelectItem>
                      <SelectItem value="promo">Promo / Offer</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {contentType === "daily_special" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs">Item name</Label>
                      <Input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="Gajar Halwa" />
                    </div>
                    <div>
                      <Label className="text-xs">Price ₹</Label>
                      <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="80" type="number" />
                    </div>
                  </div>
                )}
                {contentType === "festival_greeting" && (
                  <div>
                    <Label className="text-xs">Festival</Label>
                    <Select value={festivalName} onValueChange={setFestivalName}>
                      <SelectTrigger><SelectValue placeholder="Pick festival" /></SelectTrigger>
                      <SelectContent>
                        {["Diwali", "Holi", "Eid", "Christmas", "Onam", "Pongal", "Navratri", "New Year"].map((f) => (
                          <SelectItem key={f} value={f}>{f}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <Button onClick={handleGenerateAI} disabled={aiLoading} size="sm" variant="outline" className="w-full">
                <Sparkles className={cn("w-3.5 h-3.5 mr-1", aiLoading && "animate-pulse")} />
                {aiLoading ? "AI drafting…" : "Generate with AI"}
              </Button>
            </CardContent>
          </Card>

          {/* Template selector */}
          <div>
            <Label htmlFor="tpl-sel">Use a saved template (optional)</Label>
            <Select value={templateId} onValueChange={handleSelectTemplate}>
              <SelectTrigger id="tpl-sel"><SelectValue placeholder="Pick a template — its content will fill the message box" /></SelectTrigger>
              <SelectContent>
                {templates.length === 0 ? (
                  <SelectItem value="__none" disabled>No templates yet — save one in the Templates tab</SelectItem>
                ) : (
                  templates.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} · {channelTypeLabel(t.channel || "whatsapp")}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>

          {/* Channel selector */}
          <div>
            <Label htmlFor="ch-sel">Channel</Label>
            <Select value={connectedChannelId} onValueChange={setConnectedChannelId}>
              <SelectTrigger id="ch-sel"><SelectValue placeholder="Auto (default WhatsApp)" /></SelectTrigger>
              <SelectContent>
                {connectedChannels.length === 0 ? (
                  <SelectItem value="__none" disabled>No connected channels — connect one in the Channels tab</SelectItem>
                ) : (
                  connectedChannels.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {channelTypeLabel(c.type)} · {channelLabel(c)}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
            <p className="text-[10px] text-muted-foreground mt-1">Only connected channels are listed. Leave blank to use the default WhatsApp channel.</p>
          </div>

          {/* Manual fields */}
          <div>
            <Label htmlFor="b-name">Broadcast name</Label>
            <Input id="b-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali Special Offer" />
          </div>

          <div>
            <Label htmlFor="b-msg">Message</Label>
            <Textarea id="b-msg" value={message} onChange={(e) => setMessage(e.target.value)} rows={4} placeholder="Type your message or use the AI generator above. Use {{name}} for personalization." />
            <div className="flex items-center justify-between mt-1">
              <p className="text-[10px] text-muted-foreground">{message.length}/5000 chars · plain text · use {"{{name}}"} to personalize</p>
              {showOptOutPrompt && (
                <Badge className="bg-amber-100 text-amber-800 text-[10px] gap-1">
                  <AlertCircle className="w-3 h-3" />No opt-out line
                </Badge>
              )}
            </div>
          </div>

          {/* Opt-out prompt banner (amber, subtle) */}
          {showOptOutPrompt && (
            <div className="rounded-md bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
              <div className="flex items-start gap-2">
                <Sparkles className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <div>
                  <span className="font-medium">Tip:</span> Include an opt-out instruction like <code className="px-1 py-0.5 rounded bg-amber-100">Reply STOP to unsubscribe</code> to keep your number healthy. Customers who reply STOP are auto-excluded from future broadcasts.
                </div>
              </div>
            </div>
          )}

          {/* Personalization */}
          <div className="rounded-md border border-border p-3 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <Label htmlFor="pers" className="text-sm font-medium">Personalize with recipient name</Label>
                <p className="text-[11px] text-muted-foreground">Replaces <code>{"{{name}}"}</code> with each recipient’s name. Falls back to “there” if no name is set.</p>
              </div>
              <Switch id="pers" checked={personalized} onCheckedChange={setPersonalized} />
            </div>
            {personalized && message.includes("{{name}}") && (
              <div className="rounded-md bg-secondary/40 p-2 text-[11px]">
                <div className="text-muted-foreground mb-0.5">Preview (using sample name “Amit”):</div>
                <div className="whitespace-pre-wrap">{previewMessage.slice(0, 240)}{previewMessage.length > 240 ? "…" : ""}</div>
              </div>
            )}
            {personalized && !message.includes("{{name}}") && (
              <p className="text-[11px] text-amber-700">
                Tip: add <code>{"{{name}}"}</code> somewhere in your message to make personalization visible.
              </p>
            )}
          </div>

          {/* Audience */}
          <div>
            <Label>Audience</Label>
            <Select
              value={audienceType === "list" ? "list" : audienceType}
              onValueChange={(v: any) => {
                if (v === "list") { setAudienceType("list"); return }
                setAudienceType(v)
                setRecipientListId("")
              }}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All opted-in customers</SelectItem>
                <SelectItem value="segment">Customer segment (VIP/regular/at-risk)</SelectItem>
                <SelectItem value="individuals">Specific phone numbers</SelectItem>
                <SelectItem value="list">Saved recipient list</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {audienceType === "segment" && (
            <div>
              <Label>Segment</Label>
              <Select value={segmentName} onValueChange={setSegmentName}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="vip">VIP customers</SelectItem>
                  <SelectItem value="regular">Regular customers</SelectItem>
                  <SelectItem value="at_risk">At-risk customers</SelectItem>
                  <SelectItem value="churned">Churned customers</SelectItem>
                  <SelectItem value="new">New customers</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}

          {audienceType === "individuals" && (
            <div>
              <Label htmlFor="phones">Phone numbers</Label>
              <Textarea id="phones" value={phones} onChange={(e) => setPhones(e.target.value)} rows={2} placeholder="Comma-separated, e.g. 919876543210, 919812345678" />
            </div>
          )}

          {audienceType === "list" && (
            <div>
              <Label htmlFor="list-sel">Recipient list</Label>
              <Select value={recipientListId} onValueChange={handleSelectRecipientList}>
                <SelectTrigger id="list-sel"><SelectValue placeholder="Pick a saved list" /></SelectTrigger>
                <SelectContent>
                  {recipientLists.length === 0 ? (
                    <SelectItem value="__none" disabled>No saved lists — create one in the Recipient Lists tab</SelectItem>
                  ) : (
                    recipientLists.map((l) => {
                      const count = parseRecipientIds(l.recipientIds).length
                      return (
                        <SelectItem key={l.id} value={l.id}>
                          {l.name} · {count} recipient{count === 1 ? "" : "s"}
                        </SelectItem>
                      )
                    })
                  )}
                </SelectContent>
              </Select>
            </div>
          )}

          {/* Scheduling */}
          <div className="rounded-md border border-border p-3 space-y-3">
            <Label className="text-sm font-medium">When to send</Label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSendMode("now")}
                className={cn(
                  "rounded-md border p-2 text-left transition-colors",
                  sendMode === "now" ? "border-brand bg-brand/5" : "border-border hover:bg-accent"
                )}
              >
                <div className="text-xs font-medium flex items-center gap-1">
                  <Send className="w-3 h-3" /> Send Now
                </div>
                <div className="text-[10px] text-muted-foreground">Send immediately after approval</div>
              </button>
              <button
                type="button"
                onClick={() => setSendMode("schedule")}
                className={cn(
                  "rounded-md border p-2 text-left transition-colors",
                  sendMode === "schedule" ? "border-brand bg-brand/5" : "border-border hover:bg-accent"
                )}
              >
                <div className="text-xs font-medium flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Schedule for…
                </div>
                <div className="text-[10px] text-muted-foreground">Pick a date + time</div>
              </button>
            </div>
            {sendMode === "schedule" && (
              <div>
                <Label htmlFor="sched">Scheduled date & time</Label>
                <Input id="sched" type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
              </div>
            )}
          </div>

          {/* Recurring */}
          <div className="rounded-md border border-border p-3 space-y-3">
            <Label className="text-sm font-medium">Recurring</Label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRecurringMode("one_time")}
                className={cn(
                  "rounded-md border p-2 text-left transition-colors",
                  recurringMode === "one_time" ? "border-brand bg-brand/5" : "border-border hover:bg-accent"
                )}
              >
                <div className="text-xs font-medium flex items-center gap-1">
                  <Send className="w-3 h-3" /> One-time
                </div>
                <div className="text-[10px] text-muted-foreground">Send once, then archive</div>
              </button>
              <button
                type="button"
                onClick={() => setRecurringMode("recurring")}
                className={cn(
                  "rounded-md border p-2 text-left transition-colors",
                  recurringMode === "recurring" ? "border-brand bg-brand/5" : "border-border hover:bg-accent"
                )}
              >
                <div className="text-xs font-medium flex items-center gap-1">
                  <Repeat className="w-3 h-3" /> Recurring
                </div>
                <div className="text-[10px] text-muted-foreground">Repeat daily, weekly, or monthly</div>
              </button>
            </div>
            {recurringMode === "recurring" && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs">Repeat</Label>
                  <Select value={recurringPattern} onValueChange={(v: any) => setRecurringPattern(v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">End date (optional)</Label>
                  <Input type="date" value={recurringEndDate} onChange={(e) => setRecurringEndDate(e.target.value)} />
                </div>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Creating…" : "Create Broadcast"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Broadcast Log Dialog ──────────────────────────────────────────────────────
function BroadcastLogDialog({ broadcastId, onClose, onChanged }: {
  broadcastId: string | null
  onClose: () => void
  onChanged: () => void
}) {
  const [log, setLog] = useState<BroadcastLog | null>(null)
  const [loading, setLoading] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    if (!broadcastId) { setLog(null); return }
    setLoading(true)
    api.get<{ log: BroadcastLog }>(`/api/v1/broadcasts/v2/${broadcastId}?view=log`)
      .then((d) => setLog(d.log))
      .catch(() => setLog(null))
      .finally(() => setLoading(false))
  }, [broadcastId])

  const handleStop = async () => {
    if (!broadcastId) return
    setStopping(true)
    try {
      await api.post(`/api/v1/broadcasts/v2/${broadcastId}/stop`, {})
      toast.success("Stop signal sent")
      onChanged()
      // Reload log
      api.get<{ log: BroadcastLog }>(`/api/v1/broadcasts/v2/${broadcastId}?view=log`)
        .then((d) => setLog(d.log)).catch(() => {})
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setStopping(false)
    }
  }

  const handleRetry = async () => {
    if (!broadcastId) return
    setRetrying(true)
    try {
      const res = await api.post<{ newBroadcastId: string; retriedCount: number }>(
        `/api/v1/broadcasts/v2/${broadcastId}/retry-failed`,
        {},
      )
      toast.success(`Retry broadcast created with ${res.retriedCount} recipient(s)`)
      onChanged()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setRetrying(false)
    }
  }

  const isSending = log?.status === "sending"
  const canRetry = (log?.status === "sent" || log?.status === "failed") && (log?.failedCount || 0) > 0

  return (
    <Dialog open={!!broadcastId} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>Broadcast Log & Delivery Status</DialogTitle>
          <DialogDescription>{log?.name}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="text-sm text-muted-foreground animate-pulse p-4">Loading log…</div>
        ) : log ? (
          <div className="space-y-3">
            {/* Summary tiles */}
            <div className="grid grid-cols-4 gap-2 sm:gap-3 text-center">
              <div className="p-2 sm:p-3 rounded-lg bg-secondary/50">
                <div className="text-base sm:text-lg font-bold">{log.recipientCount}</div>
                <div className="text-[10px] text-muted-foreground uppercase">Total</div>
              </div>
              <div className="p-2 sm:p-3 rounded-lg bg-emerald-50">
                <div className="text-base sm:text-lg font-bold text-emerald-700">{log.sentCount}</div>
                <div className="text-[10px] text-emerald-700 uppercase">Sent</div>
              </div>
              <div className="p-2 sm:p-3 rounded-lg bg-rose-50">
                <div className="text-base sm:text-lg font-bold text-rose-700">{log.failedCount}</div>
                <div className="text-[10px] text-rose-700 uppercase">Failed</div>
              </div>
              <div className="p-2 sm:p-3 rounded-lg bg-emerald-50">
                <div className="text-base sm:text-lg font-bold text-emerald-700">{log.deliveredCount}</div>
                <div className="text-[10px] text-emerald-700 uppercase">Delivered</div>
              </div>
            </div>

            {/* Stop / Retry buttons */}
            {(isSending || canRetry) && (
              <div className="flex items-center gap-2 flex-wrap">
                {isSending && (
                  <Button size="sm" variant="outline" onClick={handleStop} disabled={stopping} className="text-rose-700 border-rose-300 hover:bg-rose-50">
                    {stopping ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <StopCircle className="w-3.5 h-3.5 mr-1" />}
                    Stop Sending
                  </Button>
                )}
                {canRetry && (
                  <Button size="sm" variant="outline" onClick={handleRetry} disabled={retrying} className="text-amber-700 border-amber-300 hover:bg-amber-50">
                    {retrying ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 mr-1" />}
                    Retry Failed ({log.failedCount})
                  </Button>
                )}
              </div>
            )}

            {log.isStopped && (
              <div className="rounded-md bg-rose-50 border border-rose-200 p-2 text-[11px] text-rose-700">
                <StopCircle className="w-3.5 h-3.5 inline mr-1" />
                This broadcast was stopped{log.stoppedAt ? ` on ${fmtDateShort(log.stoppedAt)}` : ""}. Remaining recipients were left pending.
              </div>
            )}

            <Separator />

            {/* Recipient list */}
            <div className="text-sm font-medium">Per-recipient log</div>
            <div className="max-h-80 overflow-y-auto scroll-thin rounded-md border border-border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60 sticky top-0">
                  <tr>
                    <th className="text-left p-2 font-medium">Recipient</th>
                    <th className="text-left p-2 font-medium hidden sm:table-cell">Phone</th>
                    <th className="text-left p-2 font-medium">Status</th>
                    <th className="text-left p-2 font-medium hidden sm:table-cell">Sent at</th>
                    <th className="text-left p-2 font-medium">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {log.recipients.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-muted-foreground">
                        No recipients yet — approve the broadcast to populate this list.
                      </td>
                    </tr>
                  )}
                  {log.recipients.map((r) => (
                    <tr key={r.id} className="border-t border-border hover:bg-accent/40">
                      <td className="p-2">
                        <div className="font-medium">{r.name || r.phone}</div>
                        <div className="text-[10px] text-muted-foreground sm:hidden">{r.phone}</div>
                      </td>
                      <td className="p-2 hidden sm:table-cell text-muted-foreground">{r.phone}</td>
                      <td className="p-2">
                        <Badge
                          className={cn(
                            "text-[10px]",
                            r.status === "sent" ? "bg-emerald-100 text-emerald-700"
                            : r.status === "delivered" ? "bg-emerald-100 text-emerald-700"
                            : r.status === "failed" ? "bg-rose-100 text-rose-700"
                            : r.status === "pending" ? "bg-gray-100 text-gray-600"
                            : "bg-gray-100 text-gray-700"
                          )}
                        >
                          {r.status}
                        </Badge>
                      </td>
                      <td className="p-2 hidden sm:table-cell text-muted-foreground">{fmtDateShort(r.sentAt)}</td>
                      <td className="p-2 text-rose-700 text-[10px]">{r.error || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="text-sm text-muted-foreground">Broadcast not found.</div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ─── Templates Section ──────────────────────────────────────────────────────────
function TemplatesSection({ onChanged }: { onChanged: () => void }) {
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ templates: Template[] }>("/api/v1/broadcasts/templates")
      .then((d) => setTemplates(d.templates || []))
      .catch(() => setTemplates([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this template? Broadcasts already created from it are unaffected.")) return
    try {
      await api.delete(`/api/v1/broadcasts/templates?id=${id}`)
      toast.success("Template deleted")
      load(); onChanged()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="w-4 h-4 text-brand" /> Templates
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Save reusable message templates. Use <code>{"{{name}}"}</code> for personalization. Templates are loaded into the compose dialog.
            </CardDescription>
          </div>
          <NewTemplateDialog
            onCreated={() => { load(); onChanged() }}
            trigger={<Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-1" /> Create Template</Button>}
          />
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-muted-foreground animate-pulse">Loading templates…</div>
        ) : templates.length === 0 ? (
          <div className="text-center py-10">
            <FileText className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <div className="font-medium text-sm">No templates yet</div>
            <div className="text-xs text-muted-foreground mt-1">Save your first reusable message template to speed up future broadcasts.</div>
          </div>
        ) : (
          <div className="grid gap-2 max-h-96 overflow-y-auto scroll-thin">
            {templates.map((t) => (
              <div key={t.id} className="rounded-lg border border-border p-3 hover:shadow-sm transition-shadow">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <div className="font-medium text-sm">{t.name}</div>
                      <Badge variant="outline" className="text-[10px]">{channelTypeLabel(t.channel || "whatsapp")}</Badge>
                      <span className="text-[10px] text-muted-foreground">Updated {fmtDateOnly(t.updatedAt)}</span>
                    </div>
                    <div className="text-xs text-muted-foreground line-clamp-3">{t.content}</div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => handleDelete(t.id)} className="text-rose-700 hover:text-rose-800 hover:bg-rose-50">
                    <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function NewTemplateDialog({ onCreated, trigger }: {
  onCreated: () => void
  trigger: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [content, setContent] = useState("")
  const [channel, setChannel] = useState("whatsapp")
  const [saving, setSaving] = useState(false)

  const showOptOutTip = content.trim().length > 0 && !includesOptOutPrompt(content)

  const handleSave = async () => {
    if (!name.trim()) return toast.error("Template name is required")
    if (!content.trim()) return toast.error("Template content is required")
    setSaving(true)
    try {
      await api.post("/api/v1/broadcasts/templates", { name, content, channel })
      toast.success("Template saved")
      setName(""); setContent(""); setChannel("whatsapp")
      setOpen(false)
      onCreated()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>New Template</DialogTitle>
          <DialogDescription>Save a reusable message. Use <code>{"{{name}}"}</code> for personalization.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="t-name">Name</Label>
            <Input id="t-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Festival Greeting Template" />
          </div>
          <div>
            <Label htmlFor="t-channel">Channel</Label>
            <Select value={channel} onValueChange={setChannel}>
              <SelectTrigger id="t-channel"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="instagram">Instagram</SelectItem>
                <SelectItem value="website">Website</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="t-content">Content</Label>
            <Textarea id="t-content" value={content} onChange={(e) => setContent(e.target.value)} rows={5} placeholder="Hi {{name}}! Wishing you a very happy Diwali 🎉 Reply STOP to unsubscribe." />
            <p className="text-[10px] text-muted-foreground mt-1">{content.length}/5000 chars</p>
          </div>
          {showOptOutTip && (
            <div className="rounded-md bg-amber-50 border border-amber-200 p-2 text-[11px] text-amber-800 flex items-start gap-2">
              <Sparkles className="w-3 h-3 mt-0.5 shrink-0" />
              <span>Tip: include an opt-out line like <code>Reply STOP to unsubscribe</code> to keep your number healthy.</span>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Save Template"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Recipient Lists Section ──────────────────────────────────────────────────
function RecipientListsSection({ onChanged }: { onChanged: () => void }) {
  const [lists, setLists] = useState<RecipientList[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ recipientLists: RecipientList[] }>("/api/v1/broadcasts/recipient-lists")
      .then((d) => setLists(d.recipientLists || []))
      .catch(() => setLists([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this recipient list? Broadcasts already sent using it are unaffected.")) return
    try {
      await api.delete(`/api/v1/broadcasts/recipient-lists?id=${id}`)
      toast.success("Recipient list deleted")
      load(); onChanged()
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <ListChecks className="w-4 h-4 text-brand" /> Recipient Lists
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Save reusable recipient groups (a mix of saved contacts and raw phone numbers). Pick one in the compose dialog to target the same group across broadcasts.
            </CardDescription>
          </div>
          <NewRecipientListDialog
            onCreated={() => { load(); onChanged() }}
            trigger={<Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-1" /> Create List</Button>}
          />
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-muted-foreground animate-pulse">Loading lists…</div>
        ) : lists.length === 0 ? (
          <div className="text-center py-10">
            <ListChecks className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <div className="font-medium text-sm">No recipient lists yet</div>
            <div className="text-xs text-muted-foreground mt-1">Save a list (e.g. “VIP Customers”) and reuse it across broadcasts.</div>
          </div>
        ) : (
          <div className="grid gap-2 max-h-96 overflow-y-auto scroll-thin">
            {lists.map((l) => {
              const count = parseRecipientIds(l.recipientIds).length
              return (
                <div key={l.id} className="rounded-lg border border-border p-3 hover:shadow-sm transition-shadow">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1 flex-wrap">
                        <div className="font-medium text-sm">{l.name}</div>
                        <Badge variant="outline" className="text-[10px]">{count} recipient{count === 1 ? "" : "s"}</Badge>
                        <span className="text-[10px] text-muted-foreground">Updated {fmtDateOnly(l.updatedAt)}</span>
                      </div>
                      {l.description && <div className="text-xs text-muted-foreground line-clamp-2">{l.description}</div>}
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => handleDelete(l.id)} className="text-rose-700 hover:text-rose-800 hover:bg-rose-50">
                      <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function NewRecipientListDialog({ onCreated, trigger }: {
  onCreated: () => void
  trigger: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [contacts, setContacts] = useState<ContactListItem[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [rawPhones, setRawPhones] = useState("")
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState("")

  useEffect(() => {
    if (!open) return
    setLoading(true)
    api.get<{ contacts: ContactListItem[] }>("/api/v1/contacts?pageSize=100")
      .then((d) => setContacts(d.contacts || []))
      .catch(() => setContacts([]))
      .finally(() => setLoading(false))
  }, [open])

  const filtered = contacts.filter((c) => {
    if (!search) return true
    const q = search.toLowerCase()
    return (c.name?.toLowerCase().includes(q) || c.phone?.toLowerCase().includes(q) || false)
  })

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  const phoneList = useMemo(
    () => rawPhones.split(/[,\s]+/).map((s) => s.trim()).filter((s) => s.length >= 8 && /^\d+$/.test(s)),
    [rawPhones],
  )

  const totalRecipients = selected.size + phoneList.length

  const handleSave = async () => {
    if (!name.trim()) return toast.error("List name is required")
    if (totalRecipients === 0) return toast.error("Pick at least one contact or enter raw phone numbers")
    setSaving(true)
    try {
      const recipientIds = [
        ...Array.from(selected),
        ...phoneList,
      ]
      await api.post("/api/v1/broadcasts/recipient-lists", {
        name,
        description: description || undefined,
        recipientIds,
      })
      toast.success(`Recipient list saved with ${recipientIds.length} entr${recipientIds.length === 1 ? "y" : "ies"}`)
      setName(""); setDescription(""); setSelected(new Set()); setRawPhones("")
      setOpen(false)
      onCreated()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto scroll-thin">
        <DialogHeader>
          <DialogTitle>New Recipient List</DialogTitle>
          <DialogDescription>Combine saved contacts and raw phone numbers. The list is stored once and reused across broadcasts.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="rl-name">List name</Label>
              <Input id="rl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. VIP Customers" />
            </div>
            <div>
              <Label htmlFor="rl-desc">Description (optional)</Label>
              <Input id="rl-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Top 50 by visit count" />
            </div>
          </div>

          <div>
            <Label htmlFor="rl-search">Pick from saved contacts</Label>
            <Input id="rl-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or phone…" />
            <div className="mt-2 rounded-md border border-border max-h-60 overflow-y-auto scroll-thin">
              {loading ? (
                <div className="p-3 text-xs text-muted-foreground animate-pulse">Loading contacts…</div>
              ) : filtered.length === 0 ? (
                <div className="p-3 text-xs text-muted-foreground text-center">No contacts found — try a different search or add raw phone numbers below.</div>
              ) : (
                filtered.map((c) => {
                  const checked = selected.has(c.id)
                  return (
                    <label
                      key={c.id}
                      className={cn(
                        "flex items-center gap-3 p-2 border-b border-border last:border-b-0 cursor-pointer hover:bg-accent/40",
                        checked && "bg-brand/5"
                      )}
                    >
                      <Checkbox checked={checked} onCheckedChange={() => toggle(c.id)} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{c.name || "(no name)"}</div>
                        <div className="text-[10px] text-muted-foreground">{c.phone}</div>
                      </div>
                    </label>
                  )
                })
              )}
            </div>
            {selected.size > 0 && (
              <div className="mt-1 text-[11px] text-muted-foreground">{selected.size} contact{selected.size === 1 ? "" : "s"} selected</div>
            )}
          </div>

          <div>
            <Label htmlFor="rl-phones">Or add raw phone numbers</Label>
            <Textarea id="rl-phones" value={rawPhones} onChange={(e) => setRawPhones(e.target.value)} rows={2} placeholder="Comma- or space-separated, e.g. 919876543210, 919812345678" />
            {phoneList.length > 0 && (
              <div className="mt-1 text-[11px] text-muted-foreground">{phoneList.length} valid phone{phoneList.length === 1 ? "" : "s"} detected</div>
            )}
          </div>

          <div className="rounded-md bg-brand/5 border border-brand/20 p-2 text-[11px]">
            <span className="font-medium">Total recipients:</span> {totalRecipients}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Save List"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Opt-Outs Section ────────────────────────────────────────────────────────
function OptOutsSection({ onChanged }: { onChanged: () => void }) {
  const [optOuts, setOptOuts] = useState<OptOut[]>([])
  const [loading, setLoading] = useState(true)
  const [removing, setRemoving] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ optOuts: OptOut[] }>("/api/v1/opt-outs?limit=200")
      .then((d) => setOptOuts(d.optOuts || []))
      .catch(() => setOptOuts([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleRemove = async (phone: string, channel: string, id: string) => {
    if (!confirm("Remove this opt-out? The contact will be re-included in future broadcasts. Only do this if the customer has explicitly asked to be re-added.")) return
    setRemoving(id)
    try {
      await api.delete(`/api/v1/opt-outs?phone=${encodeURIComponent(phone)}&channel=${encodeURIComponent(channel)}`)
      toast.success("Opt-out removed — contact will be re-included in future broadcasts")
      load(); onChanged()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setRemoving(null)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Ban className="w-4 h-4 text-rose-600" /> Opt-Outs
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              Contacts who have opted out of broadcasts (auto-detected from “STOP”, “UNSUBSCRIBE”, “नाकार” replies, or added manually). Safe-send skips them automatically — you do not need to remove them from your contact list.
            </CardDescription>
          </div>
          <AddManualOptOutDialog
            onAdded={() => { load(); onChanged() }}
            trigger={<Button size="sm" variant="outline"><UserPlus className="w-4 h-4 mr-1" /> Add Manual Opt-Out</Button>}
          />
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-muted-foreground animate-pulse">Loading opt-outs…</div>
        ) : optOuts.length === 0 ? (
          <div className="text-center py-10">
            <ShieldCheck className="w-10 h-10 mx-auto mb-2 opacity-30" />
            <div className="font-medium text-sm">No opt-outs recorded</div>
            <div className="text-xs text-muted-foreground mt-1">
              When a customer replies STOP, UNSUBSCRIBE, नाकार, or similar, they will appear here automatically. Future broadcasts skip them — no action needed.
            </div>
          </div>
        ) : (
          <div className="grid gap-2 max-h-96 overflow-y-auto scroll-thin">
            {optOuts.map((o) => (
              <div key={o.id} className="rounded-lg border border-border p-3 hover:shadow-sm transition-shadow">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <div className="font-medium text-sm">{o.phone || "(no phone)"}</div>
                      <Badge variant="outline" className="text-[10px]">{channelTypeLabel(o.channel)}</Badge>
                      {o.optOutPhrase && (
                        <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-200 bg-amber-50">
                          “{o.optOutPhrase}”
                        </Badge>
                      )}
                      <span className="text-[10px] text-muted-foreground">Opted out {fmtDateOnly(o.createdAt)}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {o.contactId ? "Linked to a saved contact" : "Standalone phone (not linked to a saved contact)"}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => o.phone && handleRemove(o.phone, o.channel, o.id)}
                    disabled={!o.phone || removing === o.id}
                    className="text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
                  >
                    {removing === o.id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
                    Remove Opt-Out
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function AddManualOptOutDialog({ onAdded, trigger }: {
  onAdded: () => void
  trigger: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [phone, setPhone] = useState("")
  const [channel, setChannel] = useState("whatsapp")
  const [phrase, setPhrase] = useState("manual")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    const clean = phone.replace(/[^\d]/g, "")
    if (clean.length < 8) return toast.error("Enter a valid phone number (digits only, 8+ characters)")
    setSaving(true)
    try {
      await api.post("/api/v1/opt-outs", { phone: clean, channel, optOutPhrase: phrase })
      toast.success("Opt-out recorded — the contact will be excluded from future broadcasts")
      setPhone(""); setChannel("whatsapp"); setPhrase("manual")
      setOpen(false)
      onAdded()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add Manual Opt-Out</DialogTitle>
          <DialogDescription>
            For customers who asked in person, over a call, or by email to be removed from broadcasts.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="oo-phone">Phone number</Label>
            <Input id="oo-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="919876543210" />
            <p className="text-[10px] text-muted-foreground mt-1">Digits only — country code + number.</p>
          </div>
          <div>
            <Label htmlFor="oo-channel">Channel</Label>
            <Select value={channel} onValueChange={setChannel}>
              <SelectTrigger id="oo-channel"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="instagram">Instagram</SelectItem>
                <SelectItem value="website">Website</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="oo-phrase">Reason / phrase (optional)</Label>
            <Input id="oo-phrase" value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="manual" />
            <p className="text-[10px] text-muted-foreground mt-1">Defaults to “manual”. Free-text so you can record the source (e.g. “asked at counter”).</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Record Opt-Out"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
