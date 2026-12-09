"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — UNIFIED INBOX
//
// Two-pane (list + detail) on desktop; single-pane with back button on mobile.
// Real-time updates via SSE EventSource at /api/v1/inbox/stream (genuine push,
// not polling). Server-side scope enforcement is applied to every list/detail
// query — a scoped-out teammate CANNOT reach a hidden conversation by direct
// API request (the API returns 403/404).
//
// Modes:
//   - Inbox mode: two-pane conversation list + detail
//   - Contacts mode: contact list + contact detail (linked conversations)
//
// Sub-views:
//   - Labels management: dialog listing existing labels + create/delete
//   - Bulk actions bar: appears when ≥1 conversation is selected
//
// Phone masking: when the calling user's scope has maskPhoneNumbers=true, the
// API returns already-masked phone numbers ("+91*****43210"). The frontend
// additionally guards against unmasked leaks by treating all customer.phone
// values as opaque (we never re-format or re-extract digits).
// ════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Search, MessageCircle, Instagram, Globe, Smartphone,
  Tag, ChevronLeft, Send, StickyNote,
  Archive, ArchiveRestore, UserPlus, X, Check, CheckCheck, CheckCircle2,
  AlertCircle, Clock, Loader2, Settings, Inbox as InboxIcon, Users as UsersIcon,
  Phone, Mail, Hash, User as UserIcon, Circle, Reply, Trash2, Plus, Filter as FilterIcon,
  RefreshCw, Eye, EyeOff, ArrowLeft, Bell, Copy, ChevronRight, Radio,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Label as UILabel } from "@/components/ui/label"
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from "@/components/ui/sheet"
import { api, ApiError, type MeResponse, type UserScope } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useAppStore } from "@/lib/store"

// ─── Types ─────────────────────────────────────────────────────────────────

interface Teammate {
  id: string
  name: string | null
  email: string
  role: string
  isActive: boolean
}
interface Label {
  id: string
  name: string
  color: string
}
interface ChannelMeta {
  id: string
  type: string
  label: string | null
  phoneNumber: string | null
  accountUsername: string | null
}
interface ConversationListItem {
  id: string
  channel: string
  sessionId: string
  connectedChannel: ChannelMeta | null
  startedAt: string
  lastMessageAt: string
  messageCount: number
  escalated: boolean
  resolved: boolean
  chatbotName: string
  preview: string
  assignedTo: string | null
  assignedToName: string | null
  isArchived: boolean
  labels: Label[]
  unreadCount: number
  customerName: string | null
  customerPhone: string | null
  customerHandle: string | null
  customerEmail: string | null
}
interface InboxMessage {
  id: string
  role: string
  content: string
  modelUsed: string | null
  responseMs: number
  cacheHit: boolean
  confidence: number | null
  knowledgeSource: string | null
  deliveryStatus: string | null
  senderType: string
  senderUserId: string | null
  senderName: string | null
  createdAt: string
}
interface PrivateNote {
  id: string
  authorId: string
  authorName: string
  content: string
  createdAt: string
}
interface ConversationDetail {
  id: string
  channel: string
  sessionId: string
  connectedChannel: ChannelMeta | null
  startedAt: string
  lastMessageAt: string
  messageCount: number
  escalated: boolean
  resolved: boolean
  chatbotName: string
  assignedTo: string | null
  assignedToName: string | null
  isArchived: boolean
  labels: Label[]
  customer: {
    id: string | null
    name: string | null
    phone: string | null
    email: string | null
    handle: string | null
    customFields: Record<string, unknown> | null
  }
  messages: InboxMessage[]
  notes: PrivateNote[]
}
interface ContactListItem {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  handle: string | null
  avatarUrl: string | null
  notes: string | null
  customFields: Record<string, unknown> | null
  labels: Label[]
  lastConversationAt: string | null
  lastChannel: string | null
}

type ChannelBucket = "whatsapp" | "whatsapp_qr" | "instagram" | "website" | "demo"
type InboxView = "inbox" | "contacts"

// ─── Helpers ────────────────────────────────────────────────────────────────

function channelBucket(raw: string): ChannelBucket {
  if (raw === "whatsapp_qr") return "whatsapp_qr"
  if (raw === "instagram") return "instagram"
  if (raw === "whatsapp") return "whatsapp"
  if (raw === "widget" || raw === "website") return "website"
  return "demo"
}

function ChannelIcon({ bucket }: { bucket: ChannelBucket }) {
  const cls = "flex items-center justify-center w-9 h-9 rounded-full text-xs font-medium shrink-0"
  switch (bucket) {
    case "whatsapp":
    case "whatsapp_qr":
      return <div className={cn(cls, "bg-green-100 text-green-700")}><MessageCircle className="w-4 h-4" /></div>
    case "instagram":
      return <div className={cn(cls, "bg-pink-50 text-pink-700")}><Instagram className="w-4 h-4" /></div>
    case "website":
      return <div className={cn(cls, "bg-brand/10 text-brand")}><Globe className="w-4 h-4" /></div>
    default:
      return <div className={cn(cls, "bg-secondary text-muted-foreground")}>D</div>
  }
}

function channelLongLabel(bucket: ChannelBucket, channel: ChannelMeta | null): string {
  if (bucket === "whatsapp_qr" && channel?.phoneNumber) return `WhatsApp — ${channel.phoneNumber}`
  if (bucket === "whatsapp_qr") return "WhatsApp (QR-linked)"
  if (bucket === "whatsapp") return "WhatsApp (Business API)"
  if (bucket === "instagram") {
    if (channel?.accountUsername) return `Instagram — @${channel.accountUsername}`
    return "Instagram"
  }
  if (bucket === "website") return "Website"
  return "Demo"
}

function timeAgo(iso: string): string {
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
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function initials(name: string | null, fallback = "?"): string {
  if (!name) return fallback
  const parts = name.trim().split(/\s+/).slice(0, 2)
  if (parts.length === 0) return fallback
  return parts.map((p) => p[0]?.toUpperCase() || "").join("") || fallback
}

function is404(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}
function is403(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403
}

function deliveryIcon(status: string | null) {
  switch (status) {
    case "read":
      return <CheckCheck className="w-3 h-3 text-brand" aria-label="Read" />
    case "delivered":
      return <CheckCheck className="w-3 h-3 text-muted-foreground" aria-label="Delivered" />
    case "sent":
      return <Check className="w-3 h-3 text-muted-foreground" aria-label="Sent" />
    case "pending":
      return <Clock className="w-3 h-3 text-muted-foreground" aria-label="Pending" />
    case "failed":
      return <AlertCircle className="w-3 h-3 text-red-500" aria-label="Failed" />
    default:
      return null
  }
}

// ─── Inline label chip (color from server) ──────────────────────────────────

function LabelChip({
  label,
  onRemove,
  removable = false,
}: {
  label: Label
  onRemove?: () => void
  removable?: boolean
}) {
  // Pick a readable text color based on the label's hex background.
  const hex = label.color.replace("#", "")
  const r = parseInt(hex.slice(0, 2), 16) || 0
  const g = parseInt(hex.slice(2, 4), 16) || 0
  const b = parseInt(hex.slice(4, 6), 16) || 0
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  const textColor = luminance > 0.6 ? "#0b3d20" : "#ffffff"
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap"
      style={{ backgroundColor: label.color, color: textColor }}
      title={label.name}
    >
      {label.name}
      {removable && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRemove?.() }}
          className="hover:bg-black/20 rounded-full p-0.5 -mr-1"
          aria-label={`Remove ${label.name} label`}
        >
          <X className="w-2.5 h-2.5" />
        </button>
      )}
    </span>
  )
}

// ─── Main InboxTab ──────────────────────────────────────────────────────────

export function InboxTab({ me }: { me: MeResponse }) {
  const scope = me.user.scope
  const isOwner = me.user.role === "owner" || !scope
  const canSendReplies = isOwner || scope?.canSendReplies !== false
  const canUseBulk = isOwner || scope?.canUseBulkActions !== false
  const maskPhone = !isOwner && !!scope?.maskPhoneNumbers

  const [view, setView] = useState<InboxView>("inbox")

  return (
    <div className="space-y-4">
      {/* Top toolbar — view toggle (Inbox / Contacts) + Labels manager + refresh */}
      <InboxToolbar
        me={me}
        view={view}
        setView={setView}
        isOwner={isOwner}
        maskPhone={maskPhone}
      />
      {view === "inbox" ? (
        <InboxPane me={me} isOwner={isOwner} canSendReplies={canSendReplies} canUseBulk={canUseBulk} maskPhone={maskPhone} />
      ) : (
        <ContactsPane me={me} maskPhone={maskPhone} />
      )}
    </div>
  )
}

// ─── Toolbar ─────────────────────────────────────────────────────────────────

function InboxToolbar({
  me, view, setView, isOwner, maskPhone,
}: {
  me: MeResponse
  view: InboxView
  setView: (v: InboxView) => void
  isOwner: boolean
  maskPhone: boolean
}) {
  const [labelsOpen, setLabelsOpen] = useState(false)
  const [labels, setLabels] = useState<Label[]>([])
  const [contactLabels, setContactLabels] = useState<Label[]>([])

  const loadLabels = useCallback(async () => {
    try {
      const d = await api.get<{ labels: Label[]; contactLabels: Label[] }>("/api/v1/inbox/labels")
      setLabels(d.labels || [])
      setContactLabels(d.contactLabels || [])
    } catch {
      /* ignore — backend may not be available yet */
    }
  }, [])

  return (
    <>
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex bg-muted/60 rounded-lg p-1 gap-1">
          <button
            type="button"
            onClick={() => setView("inbox")}
            aria-pressed={view === "inbox"}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-colors min-h-[36px]",
              view === "inbox" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            <InboxIcon className="w-4 h-4" /> Inbox
          </button>
          <button
            type="button"
            onClick={() => setView("contacts")}
            aria-pressed={view === "contacts"}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-colors min-h-[36px]",
              view === "contacts" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
            )}
          >
            <UsersIcon className="w-4 h-4" /> Contacts
          </button>
        </div>
        <div className="flex items-center gap-2">
          {maskPhone && (
            <Badge variant="outline" className="text-[10px] gap-1 border-amber-300 text-amber-700 bg-amber-50">
              <EyeOff className="w-3 h-3" /> Phone numbers masked
            </Badge>
          )}
          {isOwner && (
            <Button variant="outline" size="sm" onClick={() => { setLabelsOpen(true); loadLabels() }} className="h-8">
              <Tag className="w-3.5 h-3.5 mr-1.5" /> Labels
            </Button>
          )}
        </div>
      </div>
      {isOwner && labelsOpen && (
        <LabelsManagerDialog
          open={labelsOpen}
          onOpenChange={setLabelsOpen}
          labels={labels}
          setLabels={setLabels}
          contactLabels={contactLabels}
          setContactLabels={setContactLabels}
          onReload={loadLabels}
        />
      )}
    </>
  )
}

// ─── Inbox pane (two-pane list + detail) ─────────────────────────────────────

function InboxPane({
  me, isOwner, canSendReplies, canUseBulk, maskPhone,
}: {
  me: MeResponse
  isOwner: boolean
  canSendReplies: boolean
  canUseBulk: boolean
  maskPhone: boolean
}) {
  const [conversations, setConversations] = useState<ConversationListItem[]>([])
  const [teammates, setTeammates] = useState<Teammate[]>([])
  const [channels, setChannels] = useState<ChannelMeta[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [channel, setChannel] = useState("all")
  const [connectedChannelId, setConnectedChannelId] = useState("all")
  const [assignedTo, setAssignedTo] = useState("all")
  const [labelId, setLabelId] = useState("all")
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [archivedFilter, setArchivedFilter] = useState<"active" | "archived">("active")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ConversationDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkMode, setBulkMode] = useState(false)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [total, setTotal] = useState(0)
  const [filtersOpenMobile, setFiltersOpenMobile] = useState(false)
  const [sseStatus, setSseStatus] = useState<"connecting" | "open" | "closed" | "error">("connecting")
  const [newMessageBadge, setNewMessageBadge] = useState(0)

  // ─── Load channels + teammates (one-shot) ─────────────────────────────────
  useEffect(() => {
    api.get<{ channels: ChannelMeta[] }>("/api/v1/channels").then((d) => setChannels(d.channels || [])).catch(() => {})
  }, [])

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ pageSize: "30", page: String(page) })
      if (search) params.set("search", search)
      if (channel !== "all") params.set("channel", channel)
      if (connectedChannelId !== "all") params.set("connectedChannelId", connectedChannelId)
      if (assignedTo !== "all") params.set("assignedTo", assignedTo)
      if (labelId !== "all") params.set("labelId", labelId)
      if (unreadOnly) params.set("unread", "true")
      params.set("archived", archivedFilter === "archived" ? "true" : "false")
      const d = await api.get<{
        conversations: ConversationListItem[]
        teammates: Teammate[]
        total: number
        totalPages: number
      }>(`/api/v1/inbox/conversations?${params}`)
      setConversations(d.conversations || [])
      setTotal(d.total || 0)
      setTotalPages(d.totalPages || 1)
      if (d.teammates?.length) setTeammates(d.teammates)
    } catch (err: any) {
      toast.error(err.message || "Failed to load inbox")
    } finally {
      setLoading(false)
    }
  }, [page, search, channel, connectedChannelId, assignedTo, labelId, unreadOnly, archivedFilter])

  useEffect(() => { loadList() }, [loadList])

  // ─── SSE subscription (genuine push, not polling) ────────────────────────
  useEffect(() => {
    setSseStatus("connecting")
    let es: EventSource | null = null
    try {
      es = new EventSource("/api/v1/inbox/stream")
    } catch {
      setSseStatus("error")
      return
    }
    es.onopen = () => setSseStatus("open")
    es.onerror = () => setSseStatus("error")
    es.addEventListener("new_message", (e: MessageEvent) => {
      try {
        const payload = JSON.parse(e.data)
        const { conversationId, message } = payload
        // Prepend the conversation to the top of the list + bump unread.
        setConversations((prev) => {
          const existing = prev.find((c) => c.id === conversationId)
          if (existing) {
            const updated: ConversationListItem = {
              ...existing,
              lastMessageAt: message.createdAt,
              preview: message.content?.slice(0, 80) || existing.preview,
              unreadCount: selectedId === conversationId ? 0 : existing.unreadCount + 1,
            }
            return [updated, ...prev.filter((c) => c.id !== conversationId)]
          }
          // Conversation not in current list — fetch the list to add it at top.
          // (Avoids fabricating a partial ConversationListItem object.)
          loadList()
          return prev
        })
        // If the conversation is open in detail, append the message to the thread
        // (and reset unread since we just saw it).
        setDetail((prev) => {
          if (!prev || prev.id !== conversationId) return prev
          return {
            ...prev,
            messages: [...prev.messages, {
              id: message.id,
              role: message.role,
              content: message.content,
              modelUsed: null,
              responseMs: 0,
              cacheHit: false,
              confidence: null,
              knowledgeSource: message.senderType === "teammate" ? "teammate" : null,
              deliveryStatus: message.deliveryStatus,
              senderType: message.senderType,
              senderUserId: message.senderUserId,
              senderName: message.senderName,
              createdAt: message.createdAt,
            }],
            lastMessageAt: message.createdAt,
            messageCount: prev.messageCount + 1,
          }
        })
        // Notification badge — bump only if the message is from a customer (not
        // from our own teammate replies, since we just sent those).
        if (message.senderType === "customer") {
          setNewMessageBadge((n) => n + 1)
        }
      } catch { /* ignore malformed event */ }
    })
    es.addEventListener("conversation_update", (e: MessageEvent) => {
      try {
        const payload = JSON.parse(e.data)
        const { conversationId, update } = payload
        setConversations((prev) => prev.map((c) => {
          if (c.id !== conversationId) return c
          const next = { ...c }
          if (update.subtype === "assigned") {
            next.assignedTo = update.assignedTo || null
            next.assignedToName = update.assignedToName || null
          } else if (update.subtype === "label_added") {
            next.labels = [...next.labels, update.label]
          } else if (update.subtype === "label_removed") {
            next.labels = next.labels.filter((l) => l.id !== update.labelId)
          } else if (update.subtype === "labels_bulk_added") {
            // Already present labels are deduped by id.
            const existing = new Set(next.labels.map((l) => l.id))
            const additions = (update.labelIds || []).filter((id: string) => !existing.has(id))
            // We don't have full label objects here — they'll show on next reload.
            if (additions.length > 0) loadList()
          } else if (update.subtype === "archived") {
            next.isArchived = !!update.isArchived
          }
          return next
        }))
        // If the conversation is open in detail, sync the detail view too.
        setDetail((prev) => {
          if (!prev || prev.id !== conversationId) return prev
          if (update.subtype === "assigned") {
            return { ...prev, assignedTo: update.assignedTo || null, assignedToName: update.assignedToName || null }
          }
          if (update.subtype === "label_added") {
            return { ...prev, labels: [...prev.labels, update.label] }
          }
          if (update.subtype === "label_removed") {
            return { ...prev, labels: prev.labels.filter((l) => l.id !== update.labelId) }
          }
          if (update.subtype === "archived") {
            return { ...prev, isArchived: !!update.isArchived }
          }
          if (update.subtype === "note_added") {
            return { ...prev, notes: [...prev.notes, update.note] }
          }
          return prev
        })
      } catch { /* ignore */ }
    })
    return () => {
      try { es?.close() } catch {}
      setSseStatus("closed")
    }
  }, [selectedId, loadList])

  // ─── Open a conversation ─────────────────────────────────────────────────
  const openConversation = useCallback(async (c: ConversationListItem) => {
    setSelectedId(c.id)
    setNewMessageBadge(0) // clear badge when user opens something
    setDetailLoading(true)
    try {
      const d = await api.get<{ conversation: ConversationDetail }>(`/api/v1/inbox/conversations/${c.id}`)
      setDetail(d.conversation)
      // The detail endpoint marks the conversation as read — reflect that in
      // the list (zero out the unread count for this row).
      setConversations((prev) => prev.map((x) => x.id === c.id ? { ...x, unreadCount: 0 } : x))
    } catch (err: any) {
      if (is403(err)) toast.error("You don't have access to this conversation")
      else if (is404(err)) toast.error("Conversation not found")
      else toast.error(err.message || "Failed to load conversation")
      setSelectedId(null)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  // ─── Refresh detail (after a label/assign action) ────────────────────────
  const refreshDetail = useCallback(async () => {
    if (!selectedId) return
    try {
      const d = await api.get<{ conversation: ConversationDetail }>(`/api/v1/inbox/conversations/${selectedId}`)
      setDetail(d.conversation)
    } catch {}
  }, [selectedId])

  // ─── Bulk selection handlers ─────────────────────────────────────────────
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  const selectAll = () => setSelectedIds(new Set(conversations.map((c) => c.id)))
  const clearSelection = () => setSelectedIds(new Set())

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col md:flex-row gap-3 md:gap-4 h-[calc(100vh-220px)] min-h-[500px]">
      {/* Left pane — conversation list */}
      <div
        className={cn(
          "flex-1 md:flex-none md:w-2/5 lg:w-[38%] xl:w-1/3 flex flex-col min-h-0 rounded-lg border bg-card overflow-hidden",
          selectedId && "hidden md:flex"
        )}
        aria-label="Conversation list"
      >
        {/* Channels & Leads Configuration Bar */}
        <div className="px-3 py-2 bg-brand/5 border-b flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 text-foreground font-medium truncate">
            <Radio className="w-3.5 h-3.5 text-brand shrink-0" />
            <span className="truncate">WhatsApp, Instagram & Web Leads</span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => useAppStore.getState().setDashboardTab("channels")}
            className="h-6 text-[11px] px-2 border-brand/30 text-brand hover:bg-brand/10 shrink-0 font-medium"
          >
            Configure →
          </Button>
        </div>

        {/* Search + filter row */}
        <div className="p-3 border-b shrink-0 space-y-2 bg-background">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
              <Input
                placeholder="Search name, phone, message…"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                onKeyDown={(e) => e.key === "Enter" && loadList()}
                className="pl-9 h-9 text-sm"
                aria-label="Search conversations"
              />
            </div>
            <Button
              variant={filtersOpenMobile ? "default" : "outline"}
              size="sm"
              className="h-9 md:hidden"
              onClick={() => setFiltersOpenMobile((v) => !v)}
              aria-label="Toggle filters"
            >
              <FilterIcon className="w-3.5 h-3.5" />
            </Button>
          </div>
          <div className={cn("flex flex-wrap items-center gap-2", !filtersOpenMobile && "hidden md:flex")}>
            <Select value={channel} onValueChange={(v) => { setChannel(v); setPage(1) }}>
              <SelectTrigger className="w-full sm:w-32 h-9 text-xs" aria-label="Channel filter"><SelectValue placeholder="Channel" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All channels</SelectItem>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="whatsapp_qr">WhatsApp (QR)</SelectItem>
                <SelectItem value="instagram">Instagram</SelectItem>
                <SelectItem value="widget">Website</SelectItem>
                <SelectItem value="demo">Demo</SelectItem>
              </SelectContent>
            </Select>
            <Select value={connectedChannelId} onValueChange={(v) => { setConnectedChannelId(v); setPage(1) }}>
              <SelectTrigger className="w-full sm:w-40 h-9 text-xs" aria-label="Connected channel filter">
                <SelectValue placeholder="Number" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All numbers</SelectItem>
                {channels.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.label || (c.phoneNumber ? c.phoneNumber : c.accountUsername ? `@${c.accountUsername}` : c.type)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={assignedTo} onValueChange={(v) => { setAssignedTo(v); setPage(1) }}>
              <SelectTrigger className="w-full sm:w-36 h-9 text-xs" aria-label="Assignee filter"><SelectValue placeholder="Assignee" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All assignees</SelectItem>
                <SelectItem value="unassigned">Unassigned</SelectItem>
                <SelectItem value="me">Assigned to me</SelectItem>
                {teammates.filter((t) => t.isActive).map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={labelId} onValueChange={(v) => { setLabelId(v); setPage(1) }}>
              <SelectTrigger className="w-full sm:w-32 h-9 text-xs" aria-label="Label filter"><SelectValue placeholder="Label" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All labels</SelectItem>
                {/* Labels loaded lazily when filters are first used. */}
                <LabelsForFilter onLoad={async (set) => {
                  try {
                    const d = await api.get<{ labels: Label[] }>("/api/v1/inbox/labels")
                    set(d.labels || [])
                  } catch {}
                }} />
              </SelectContent>
            </Select>
            <Button
              variant={archivedFilter === "archived" ? "default" : "outline"}
              size="sm"
              className="h-9 text-xs"
              onClick={() => { setArchivedFilter(archivedFilter === "archived" ? "active" : "archived"); setPage(1) }}
            >
              <Archive className="w-3.5 h-3.5 mr-1" />
              {archivedFilter === "archived" ? "Archived" : "Active"}
            </Button>
            <Button
              variant={unreadOnly ? "default" : "outline"}
              size="sm"
              className="h-9 text-xs"
              onClick={() => { setUnreadOnly(!unreadOnly); setPage(1) }}
              aria-pressed={unreadOnly}
            >
              Unread
            </Button>
          </div>
          {/* Bulk-action bar */}
          {canUseBulk && (
            <div className="flex items-center gap-2 pt-1">
              <Button
                variant={bulkMode ? "default" : "outline"}
                size="sm"
                className="h-7 text-xs"
                onClick={() => { setBulkMode(!bulkMode); if (bulkMode) clearSelection() }}
              >
                {bulkMode ? "Cancel select" : "Select"}
              </Button>
              {bulkMode && conversations.length > 0 && (
                <button onClick={selectAll} className="text-[11px] text-brand hover:underline">All</button>
              )}
              {bulkMode && selectedIds.size > 0 && (
                <button onClick={clearSelection} className="text-[11px] text-muted-foreground hover:underline">Clear ({selectedIds.size})</button>
              )}
              <span className="ml-auto text-[10px] text-muted-foreground">
                {sseStatus === "open" && <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-green-500 inline-block" /> live</span>}
                {sseStatus === "connecting" && <span className="inline-flex items-center gap-1"><Loader2 className="w-2.5 h-2.5 animate-spin" /> connecting</span>}
                {sseStatus === "error" && <span className="text-amber-600">reconnecting…</span>}
                {newMessageBadge > 0 && <Badge className="ml-1 bg-red-500 text-white text-[9px]">{newMessageBadge} new</Badge>}
              </span>
            </div>
          )}
          {canUseBulk && bulkMode && selectedIds.size > 0 && (
            <BulkActionBar
              selectedIds={selectedIds}
              teammates={teammates}
              onDone={() => { clearSelection(); loadList() }}
            />
          )}
        </div>
        {/* List scroll area */}
        <ScrollArea className="flex-1 min-h-0">
          {loading ? (
            <div className="p-4 space-y-2">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 rounded-lg bg-muted/40 animate-pulse" />
              ))}
            </div>
          ) : conversations.length === 0 ? (
            <div className="text-center py-12 px-4">
              <InboxIcon className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
              <div className="text-sm text-muted-foreground">
                {archivedFilter === "archived"
                  ? "No archived conversations."
                  : "No conversations match your filters."}
              </div>
              {!isOwner && (
                <div className="text-[11px] text-muted-foreground mt-2 max-w-xs mx-auto">
                  Your scope may restrict which channels or labels you can see. Ask the owner to update your access.
                </div>
              )}
            </div>
          ) : (
            <ul className="divide-y">
              {conversations.map((c) => {
                const bucket = channelBucket(c.channel)
                const active = selectedId === c.id
                const checked = selectedIds.has(c.id)
                return (
                  <li
                    key={c.id}
                    className={cn(
                      "flex items-start gap-2 p-3 cursor-pointer transition-colors hover:bg-accent/40 border-l-2",
                      active ? "bg-brand/5 border-l-brand" : "border-l-transparent"
                    )}
                    onClick={() => !bulkMode && openConversation(c)}
                  >
                    {bulkMode && canUseBulk && (
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleSelect(c.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-1"
                        aria-label={`Select conversation ${c.id}`}
                      />
                    )}
                    <ChannelIcon bucket={bucket} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className={cn("text-sm truncate", c.unreadCount > 0 ? "font-semibold" : "font-medium")}>
                          {c.customerName || c.customerHandle || c.customerPhone || "Unknown customer"}
                        </span>
                        {c.unreadCount > 0 && (
                          <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold" title={`${c.unreadCount} unread`}>
                            {c.unreadCount > 9 ? "9+" : c.unreadCount}
                          </span>
                        )}
                        <span className="ml-auto text-[10px] text-muted-foreground shrink-0">{timeAgo(c.lastMessageAt)}</span>
                      </div>
                      <div className="text-xs text-muted-foreground truncate">{c.preview || "No messages"}</div>
                      <div className="flex items-center gap-2 flex-wrap mt-1">
                        <span className="text-[10px] text-muted-foreground truncate inline-flex items-center gap-1">
                          <Smartphone className="w-3 h-3 shrink-0" />
                          {channelLongLabel(bucket, c.connectedChannel)}
                        </span>
                        {c.assignedToName && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground" title={`Assigned to ${c.assignedToName}`}>
                            <Avatar className="w-4 h-4">
                              <AvatarFallback className="text-[8px] bg-brand/10 text-brand">{initials(c.assignedToName, "T")}</AvatarFallback>
                            </Avatar>
                            {c.assignedToName.split(" ")[0]}
                          </span>
                        )}
                        {c.isArchived && <Badge variant="outline" className="text-[9px] h-4 px-1.5 py-0"><Archive className="w-2.5 h-2.5 mr-0.5" />Archived</Badge>}
                        {c.escalated && <Badge variant="destructive" className="text-[9px] h-4 px-1.5 py-0">Escalated</Badge>}
                        {c.resolved && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[9px] h-4 px-1.5 py-0"><CheckCircle2 className="w-2.5 h-2.5 mr-0.5" />Resolved</Badge>}
                        {c.labels.slice(0, 3).map((l) => <LabelChip key={l.id} label={l} />)}
                        {c.labels.length > 3 && <span className="text-[10px] text-muted-foreground">+{c.labels.length - 3}</span>}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </ScrollArea>
        {/* Pagination */}
        {totalPages > 1 && (
          <div className="border-t p-2 flex items-center justify-between shrink-0">
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </Button>
            <span className="text-[10px] text-muted-foreground">Page {page} / {totalPages} ({total})</span>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              Next <ChevronRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}
      </div>

      {/* Right pane — conversation detail OR empty state */}
      <div className={cn("flex-1 min-h-0 flex flex-col rounded-lg border bg-card overflow-hidden", !selectedId && "hidden md:flex")}>
        {selectedId && detail ? (
          <ConversationDetailPane
            key={detail.id}
            conversation={detail}
            me={me}
            teammates={teammates}
            isOwner={isOwner}
            canSendReplies={canSendReplies}
            onBack={() => { setSelectedId(null); setDetail(null) }}
            onRefresh={refreshDetail}
            onConversationChanged={loadList}
          />
        ) : selectedId && detailLoading ? (
          <div className="flex-1 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-brand" />
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="text-center">
              <MessageCircle className="w-12 h-12 mx-auto text-muted-foreground/30 mb-3" />
              <div className="text-sm text-muted-foreground">Select a conversation to view the full thread</div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── LabelsForFilter — lazy-loads label items inside the Select ──────────────

function LabelsForFilter({ onLoad }: { onLoad: (set: (l: Label[]) => void) => void }) {
  const [labels, setLabels] = useState<Label[]>([])
  useEffect(() => { onLoad(setLabels) }, [onLoad])
  return <>{labels.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}</>
}

// ─── BulkActionBar ────────────────────────────────────────────────────────────

function BulkActionBar({
  selectedIds, teammates, onDone,
}: {
  selectedIds: Set<string>
  teammates: Teammate[]
  onDone: () => void
}) {
  const [labelActionOpen, setLabelActionOpen] = useState(false)
  const [assignActionOpen, setAssignActionOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const ids = useMemo(() => Array.from(selectedIds), [selectedIds])

  const bulkLabel = async (labelIds: string[]) => {
    setBusy(true)
    try {
      await api.post("/api/v1/inbox/conversations/bulk", { action: "label", conversationIds: ids, labelIds })
      toast.success(`Labeled ${ids.length} conversation${ids.length === 1 ? "" : "s"}`)
      setLabelActionOpen(false)
      onDone()
    } catch (err: any) { toast.error(err.message || "Bulk label failed") } finally { setBusy(false) }
  }
  const bulkAssign = async (assigneeId: string | null) => {
    setBusy(true)
    try {
      const d = await api.post<{ updated: number }>("/api/v1/inbox/conversations/bulk", { action: "assign", conversationIds: ids, assigneeId })
      toast.success(`Assigned ${d.updated} conversation${d.updated === 1 ? "" : "s"}`)
      setAssignActionOpen(false)
      onDone()
    } catch (err: any) { toast.error(err.message || "Bulk assign failed") } finally { setBusy(false) }
  }
  const bulkArchive = async () => {
    setBusy(true)
    try {
      const d = await api.post<{ updated: number }>("/api/v1/inbox/conversations/bulk", { action: "archive", conversationIds: ids, archived: true })
      toast.success(`Archived ${d.updated} conversation${d.updated === 1 ? "" : "s"}`)
      onDone()
    } catch (err: any) { toast.error(err.message || "Bulk archive failed") } finally { setBusy(false) }
  }

  return (
    <div className="flex items-center gap-2 mt-1 p-2 rounded-md bg-brand/10 border border-brand/30">
      <span className="text-xs font-medium">{ids.length} selected</span>
      <Dialog open={labelActionOpen} onOpenChange={(o) => !busy && setLabelActionOpen(o)}>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setLabelActionOpen(true)} disabled={busy}>
          <Tag className="w-3.5 h-3.5 mr-1" /> Label
        </Button>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add labels to {ids.length} conversations</DialogTitle>
            <DialogDescription>Pick one or more labels to apply. Idempotent — already-tagged conversations stay tagged.</DialogDescription>
          </DialogHeader>
          <LabelPickerMultiple onConfirm={bulkLabel} onCancel={() => setLabelActionOpen(false)} busy={busy} />
        </DialogContent>
      </Dialog>
      <Dialog open={assignActionOpen} onOpenChange={(o) => !busy && setAssignActionOpen(o)}>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAssignActionOpen(true)} disabled={busy}>
          <UserPlus className="w-3.5 h-3.5 mr-1" /> Assign
        </Button>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Assign {ids.length} conversations</DialogTitle>
            <DialogDescription>Pick a teammate. The assignment will be applied to all selected conversations.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1 py-2">
            <Button variant="outline" size="sm" className="w-full justify-start" disabled={busy} onClick={() => bulkAssign(null)}>
              <X className="w-3.5 h-3.5 mr-2" /> Unassign
            </Button>
            {teammates.filter((t) => t.isActive).map((t) => (
              <Button key={t.id} variant="outline" size="sm" className="w-full justify-start" disabled={busy} onClick={() => bulkAssign(t.id)}>
                <Avatar className="w-5 h-5 mr-2"><AvatarFallback className="text-[10px] bg-brand/10 text-brand">{initials(t.name || t.email)}</AvatarFallback></Avatar>
                {t.name || t.email}
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Button variant="outline" size="sm" className="h-7 text-xs" disabled={busy} onClick={bulkArchive}>
        <Archive className="w-3.5 h-3.5 mr-1" /> Archive
      </Button>
      {busy && <Loader2 className="w-3.5 h-3.5 animate-spin text-brand" />}
    </div>
  )
}

function LabelPickerMultiple({ onConfirm, onCancel, busy }: { onConfirm: (ids: string[]) => void; onCancel: () => void; busy: boolean }) {
  const [labels, setLabels] = useState<Label[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  useEffect(() => {
    api.get<{ labels: Label[] }>("/api/v1/inbox/labels").then((d) => setLabels(d.labels || [])).catch(() => {})
  }, [])
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id); else next.add(id)
    setSelected(next)
  }
  return (
    <div className="space-y-3 py-2">
      {labels.length === 0 ? (
        <div className="text-sm text-muted-foreground py-4 text-center">No labels yet. Create one from the Labels manager.</div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {labels.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => toggle(l.id)}
              className={cn("rounded-full px-3 py-1 text-xs font-medium transition-all", selected.has(l.id) ? "ring-2 ring-brand ring-offset-1" : "")}
              style={{ backgroundColor: l.color, color: "#fff" }}
            >
              {selected.has(l.id) && <Check className="w-3 h-3 inline mr-1" />}
              {l.name}
            </button>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" size="sm" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button size="sm" onClick={() => onConfirm(Array.from(selected))} disabled={busy || selected.size === 0}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Tag className="w-3.5 h-3.5 mr-1" />}
          Apply {selected.size > 0 ? `${selected.size} label${selected.size === 1 ? "" : "s"}` : ""}
        </Button>
      </div>
    </div>
  )
}

// ─── ConversationDetailPane ──────────────────────────────────────────────────

function ConversationDetailPane({
  conversation, me, teammates, isOwner, canSendReplies, onBack, onRefresh, onConversationChanged,
}: {
  conversation: ConversationDetail
  me: MeResponse
  teammates: Teammate[]
  isOwner: boolean
  canSendReplies: boolean
  onBack: () => void
  onRefresh: () => void
  onConversationChanged: () => void
}) {
  const [messages, setMessages] = useState<InboxMessage[]>(conversation.messages)
  const [notes, setNotes] = useState<PrivateNote[]>(conversation.notes)
  const [input, setInput] = useState("")
  const [mode, setMode] = useState<"reply" | "note">("reply")
  const [sending, setSending] = useState(false)
  const [labelsOpen, setLabelsOpen] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)
  const threadEndRef = useRef<HTMLDivElement | null>(null)
  const bucket = channelBucket(conversation.channel)
  const customerName = conversation.customer.name || conversation.customer.handle || conversation.customer.phone || "Unknown customer"

  // Sync local messages when the parent detail prop changes.
  useEffect(() => {
    setMessages(conversation.messages)
    setNotes(conversation.notes)
  }, [conversation.id, conversation.messages, conversation.notes])

  // Scroll the thread to the bottom whenever messages change.
  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ block: "end" })
  }, [messages.length])

  const send = async () => {
    const text = input.trim()
    if (!text || sending) return
    setSending(true)
    try {
      if (mode === "note") {
        const d = await api.post<{ note: PrivateNote }>(`/api/v1/inbox/conversations/${conversation.id}/note`, { content: text })
        setNotes((prev) => [...prev, d.note])
        toast.success("Note added")
      } else {
        if (!canSendReplies) {
          toast.error("Your scope does not allow sending replies")
          return
        }
        const d = await api.post<{ message: InboxMessage }>(`/api/v1/inbox/conversations/${conversation.id}/reply`, { content: text })
        // Server returns the persisted Message row; merge into thread.
        setMessages((prev) => [...prev, d.message])
        toast.success("Reply sent")
      }
      setInput("")
      onConversationChanged()
    } catch (err: any) {
      toast.error(err.message || "Failed to send")
    } finally {
      setSending(false)
    }
  }

  const toggleArchive = async () => {
    try {
      await api.post(`/api/v1/inbox/conversations/${conversation.id}/archive`, { archived: !conversation.isArchived })
      toast.success(conversation.isArchived ? "Unarchived" : "Archived")
      onRefresh()
      onConversationChanged()
    } catch (err: any) { toast.error(err.message) }
  }

  const toggleResolved = async () => {
    try {
      await api.patch(`/api/v1/conversations/${conversation.id}`, { resolved: !conversation.resolved })
      toast.success(conversation.resolved ? "Marked unresolved" : "Marked resolved")
      onRefresh()
      onConversationChanged()
    } catch (err: any) { toast.error(err.message) }
  }

  const assignTo = async (assigneeId: string | null) => {
    try {
      await api.post(`/api/v1/inbox/conversations/${conversation.id}/assign`, { assigneeId })
      toast.success(assigneeId ? "Assigned" : "Unassigned")
      setAssignOpen(false)
      onRefresh()
      onConversationChanged()
    } catch (err: any) { toast.error(err.message) }
  }

  const roundRobin = async () => {
    try {
      await api.post(`/api/v1/inbox/conversations/${conversation.id}/round-robin`)
      toast.success("Round-robin assigned")
      onRefresh()
      onConversationChanged()
    } catch (err: any) { toast.error(err.message) }
  }

  const addLabel = async (labelId: string) => {
    try {
      await api.post(`/api/v1/inbox/conversations/${conversation.id}/labels`, { labelId })
      toast.success("Label added")
      onRefresh()
      onConversationChanged()
    } catch (err: any) { toast.error(err.message) }
  }
  const removeLabel = async (labelId: string) => {
    try {
      await api.delete(`/api/v1/inbox/conversations/${conversation.id}/labels/${labelId}`)
      toast.success("Label removed")
      onRefresh()
      onConversationChanged()
    } catch (err: any) { toast.error(err.message) }
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Detail header */}
      <div className="p-3 border-b shrink-0 space-y-2 bg-background">
        <div className="flex items-start gap-2">
          <Button variant="ghost" size="sm" className="md:hidden -ml-2 h-9 w-9 p-0 shrink-0" onClick={onBack} aria-label="Back to list">
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <ChannelIcon bucket={bucket} />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-sm truncate">{customerName}</span>
              {conversation.escalated && <Badge variant="destructive" className="text-[9px] h-4 px-1.5 py-0">Escalated</Badge>}
              {conversation.resolved && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[9px] h-4 px-1.5 py-0">Resolved</Badge>}
              {conversation.isArchived && <Badge variant="outline" className="text-[9px] h-4 px-1.5 py-0"><Archive className="w-2.5 h-2.5 mr-0.5" />Archived</Badge>}
            </div>
            <div className="text-xs text-muted-foreground truncate flex items-center gap-2 mt-0.5">
              <span className="inline-flex items-center gap-1"><Smartphone className="w-3 h-3" /> {channelLongLabel(bucket, conversation.connectedChannel)}</span>
              <span>·</span>
              <span>{conversation.chatbotName}</span>
              <span>·</span>
              <span>{conversation.messageCount} messages</span>
            </div>
          </div>
        </div>
        {/* Customer contact row */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {conversation.customer.phone && <span className="inline-flex items-center gap-1 text-muted-foreground"><Phone className="w-3 h-3" /> {conversation.customer.phone}</span>}
          {conversation.customer.email && <span className="inline-flex items-center gap-1 text-muted-foreground"><Mail className="w-3 h-3" /> {conversation.customer.email}</span>}
          {conversation.customer.handle && <span className="inline-flex items-center gap-1 text-muted-foreground"><Hash className="w-3 h-3" /> {conversation.customer.handle}</span>}
          {conversation.assignedToName && (
            <span className="inline-flex items-center gap-1 ml-auto">
              <Avatar className="w-5 h-5"><AvatarFallback className="text-[10px] bg-brand/10 text-brand">{initials(conversation.assignedToName, "T")}</AvatarFallback></Avatar>
              <span className="text-muted-foreground">{conversation.assignedToName}</span>
            </span>
          )}
        </div>
        {/* Label chips */}
        {conversation.labels.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {conversation.labels.map((l) => <LabelChip key={l.id} label={l} removable onRemove={() => removeLabel(l.id)} />)}
          </div>
        )}
        {/* Action buttons */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          {/* Assign dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 text-xs">
                <UserPlus className="w-3 h-3 mr-1" /> {conversation.assignedTo ? "Re-assign" : "Assign"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[60vh] overflow-y-auto">
              <DropdownMenuLabel className="text-xs">Assign to</DropdownMenuLabel>
              <DropdownMenuItem onClick={() => assignTo(null)} className="text-xs"><X className="w-3 h-3 mr-2" /> Unassign</DropdownMenuItem>
              <DropdownMenuSeparator />
              {teammates.filter((t) => t.isActive).map((t) => (
                <DropdownMenuItem key={t.id} onClick={() => assignTo(t.id)} className="text-xs">
                  <Avatar className="w-5 h-5 mr-2"><AvatarFallback className="text-[10px] bg-brand/10 text-brand">{initials(t.name || t.email)}</AvatarFallback></Avatar>
                  {t.name || t.email}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={roundRobin} className="text-xs"><RefreshCw className="w-3 h-3 mr-2" /> Round-robin</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Label dropdown */}
          <Dialog open={labelsOpen} onOpenChange={setLabelsOpen}>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setLabelsOpen(true)}>
              <Tag className="w-3 h-3 mr-1" /> Label
            </Button>
            <DialogContent className="max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Add a label</DialogTitle>
                <DialogDescription>Click a label to add it to this conversation. Manage labels from the toolbar.</DialogDescription>
              </DialogHeader>
              <LabelPickerSingle onSelect={addLabel} onAdded={() => { setLabelsOpen(false); onRefresh() }} />
            </DialogContent>
          </Dialog>
          {/* Archive / Resolve */}
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={toggleArchive}>
            {conversation.isArchived ? <ArchiveRestore className="w-3 h-3 mr-1" /> : <Archive className="w-3 h-3 mr-1" />}
            {conversation.isArchived ? "Unarchive" : "Archive"}
          </Button>
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={toggleResolved}>
            <CheckCircle2 className="w-3 h-3 mr-1" /> {conversation.resolved ? "Unresolve" : "Resolve"}
          </Button>
        </div>
      </div>

      {/* Message thread + notes panel — shared scroll area */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="p-4 space-y-3">
          {messages.map((m) => {
            const isCustomer = m.senderType === "customer" || (m.role === "user" && m.senderType === "system")
            const isTeammate = m.senderType === "teammate"
            const isAi = m.senderType === "ai" || (m.role === "assistant" && !isTeammate)
            return (
              <div key={m.id} className={cn("flex", isCustomer ? "justify-start" : "justify-end")}>
                <div className={cn("max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2 text-sm relative",
                  isCustomer ? "bg-secondary text-foreground" :
                  isTeammate ? "bg-brand text-brand-foreground" :
                  "bg-brand/10 text-foreground border border-brand/20"
                )}>
                  {/* Sender attribution for AI / teammate */}
                  {(isTeammate || isAi) && (
                    <div className="text-[10px] font-medium mb-0.5 opacity-90">
                      {isTeammate ? (m.senderName || "Teammate") : "AI Assistant"}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words">{m.content}</div>
                  {/* Footer — timestamp + delivery + AI metadata */}
                  <div className="text-[10px] mt-1 flex items-center gap-1.5 opacity-70">
                    <span>{new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                    {isTeammate && deliveryIcon(m.deliveryStatus)}
                    {isAi && m.modelUsed && <span>· {m.modelUsed}{m.cacheHit ? " · ⚡cached" : ""}</span>}
                  </div>
                </div>
              </div>
            )
          })}

          {/* Private notes panel — visually distinct, below the thread */}
          {notes.length > 0 && (
            <div className="pt-3 mt-3 border-t-2 border-dashed border-amber-300">
              <div className="flex items-center gap-2 mb-2">
                <StickyNote className="w-4 h-4 text-amber-700" />
                <span className="text-xs font-semibold text-amber-700">Internal Notes — team only</span>
              </div>
              <div className="space-y-2">
                {notes.map((n) => (
                  <div key={n.id} className="rounded-lg bg-amber-50 border border-amber-200 p-3">
                    <div className="flex items-center gap-2 mb-1">
                      <Avatar className="w-5 h-5"><AvatarFallback className="text-[10px] bg-amber-200 text-amber-900">{initials(n.authorName, "T")}</AvatarFallback></Avatar>
                      <span className="text-xs font-medium text-amber-900">{n.authorName}</span>
                      <span className="text-[10px] text-amber-700/80 ml-auto">{new Date(n.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                    </div>
                    <div className="text-sm text-amber-950 whitespace-pre-wrap break-words">{n.content}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div ref={threadEndRef} />
        </div>
      </ScrollArea>

      {/* Reply / Note composer */}
      <div className="border-t shrink-0 p-3 bg-background">
        {/* Mode toggle — crystal clear which mode the user is in */}
        <div className={cn(
          "flex items-center gap-2 mb-2 px-2 py-1.5 rounded-md text-xs font-medium",
          mode === "note"
            ? "bg-amber-50 border border-amber-300 text-amber-900"
            : "bg-brand/5 border border-brand/20 text-brand"
        )}>
          <Switch
            checked={mode === "note"}
            onCheckedChange={(v) => setMode(v ? "note" : "reply")}
            id="mode-toggle"
            aria-label="Toggle between Reply and Private Note"
          />
          {mode === "reply" ? (
            <><Reply className="w-3.5 h-3.5" /><span>Reply to customer — sent via {channelLongLabel(bucket, conversation.connectedChannel)}</span></>
          ) : (
            <><StickyNote className="w-3.5 h-3.5" /><span>Private Note — team only, never sent to customer</span></>
          )}
        </div>
        <div className={cn(
          "rounded-lg border p-2 flex flex-col gap-2 transition-colors",
          mode === "note" ? "border-amber-300 bg-amber-50/30" : "border-brand/30 bg-brand/5"
        )}>
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={mode === "note" ? "Type an internal note for your team…" : "Type your reply to the customer…"}
            className={cn(
              "min-h-[60px] max-h-[200px] text-sm bg-transparent border-0 shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 resize-y",
              mode === "note" && "placeholder:text-amber-700/60"
            )}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send() }
            }}
            aria-label={mode === "note" ? "Private note input" : "Reply input"}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground hidden sm:inline">⌘/Ctrl + Enter to send</span>
            <div className="flex items-center gap-1.5 ml-auto">
              {mode === "note" && !canSendReplies && (
                <span className="text-[10px] text-muted-foreground">Notes always allowed</span>
              )}
              <Button
                size="sm"
                onClick={send}
                disabled={sending || !input.trim()}
                className={cn(
                  "h-8 text-xs",
                  mode === "note" ? "bg-amber-600 hover:bg-amber-700 text-white" : "bg-brand hover:bg-brand/90 text-brand-foreground"
                )}
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : mode === "note" ? <StickyNote className="w-3.5 h-3.5 mr-1" /> : <Send className="w-3.5 h-3.5 mr-1" />}
                {mode === "note" ? "Add Note" : "Send Reply"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── LabelPickerSingle — for adding a label to a single conversation ──────────

function LabelPickerSingle({ onSelect, onAdded }: { onSelect: (id: string) => void; onAdded: () => void }) {
  const [labels, setLabels] = useState<Label[]>([])
  const [name, setName] = useState("")
  const [color, setColor] = useState("#145A32")
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const d = await api.get<{ labels: Label[] }>("/api/v1/inbox/labels")
      setLabels(d.labels || [])
    } catch {}
  }, [])
  useEffect(() => { load() }, [load])
  const create = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      const d = await api.post<{ label: Label }>("/api/v1/inbox/labels", { name: name.trim(), color })
      setLabels((prev) => [...prev, d.label].sort((a, b) => a.name.localeCompare(b.name)))
      setName("")
      toast.success("Label created")
    } catch (err: any) { toast.error(err.message) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3 py-2">
      <div className="flex flex-wrap gap-2">
        {labels.length === 0 && <div className="text-sm text-muted-foreground py-2">No labels yet. Create one below.</div>}
        {labels.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => { onSelect(l.id); onAdded() }}
            className="rounded-full px-3 py-1 text-xs font-medium hover:scale-105 transition-transform"
            style={{ backgroundColor: l.color, color: "#fff" }}
          >
            {l.name}
          </button>
        ))}
      </div>
      <Separator />
      <div className="text-xs font-medium text-muted-foreground">Create new label</div>
      <div className="flex gap-2 items-center">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Label name" className="h-8 text-sm" />
        <input
          type="color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          className="h-8 w-8 rounded border cursor-pointer"
          aria-label="Label color"
        />
        <Button size="sm" className="h-8 text-xs" onClick={create} disabled={busy || !name.trim()}>
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3 mr-1" />}
          Create
        </Button>
      </div>
    </div>
  )
}

// ─── LabelsManagerDialog ────────────────────────────────────────────────────

function LabelsManagerDialog({
  open, onOpenChange, labels, setLabels, contactLabels, setContactLabels, onReload,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  labels: Label[]
  setLabels: (l: Label[]) => void
  contactLabels: Label[]
  setContactLabels: (l: Label[]) => void
  onReload: () => void
}) {
  const [name, setName] = useState("")
  const [color, setColor] = useState("#145A32")
  const [busy, setBusy] = useState(false)
  const create = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      const d = await api.post<{ label: Label }>("/api/v1/inbox/labels", { name: name.trim(), color })
      setLabels([...labels, d.label].sort((a, b) => a.name.localeCompare(b.name)))
      setName("")
      toast.success("Label created")
    } catch (err: any) { toast.error(err.message) } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    if (!confirm("Delete this label? It will be removed from all conversations.")) return
    try {
      await api.delete(`/api/v1/inbox/labels/${id}`)
      setLabels(labels.filter((l) => l.id !== id))
      toast.success("Label deleted")
    } catch (err: any) { toast.error(err.message) }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Manage labels</DialogTitle>
          <DialogDescription>Create, rename, recolor, or delete conversation labels. Contact labels are managed separately.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {/* Create new */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">Create new label</div>
            <div className="flex gap-2 items-center">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Label name" className="h-9 text-sm" />
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-9 rounded border cursor-pointer"
                aria-label="Color picker"
              />
              <Button size="sm" className="h-9" onClick={create} disabled={busy || !name.trim()}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1" />}
                Create
              </Button>
            </div>
          </div>
          <Separator />
          {/* Existing labels */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">Existing labels ({labels.length})</div>
            {labels.length === 0 ? (
              <div className="text-sm text-muted-foreground py-4 text-center">No labels yet.</div>
            ) : (
              <ul className="space-y-1">
                {labels.map((l) => (
                  <li key={l.id} className="flex items-center gap-2 p-2 rounded-md hover:bg-accent/40">
                    <span className="w-4 h-4 rounded-full border" style={{ backgroundColor: l.color }} />
                    <span className="text-sm flex-1">{l.name}</span>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-red-600" onClick={() => remove(l.id)} aria-label={`Delete ${l.name}`}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {contactLabels.length > 0 && (
            <>
              <Separator />
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">Contact labels ({contactLabels.length})</div>
                <ul className="space-y-1">
                  {contactLabels.map((l) => (
                    <li key={l.id} className="flex items-center gap-2 p-2 rounded-md hover:bg-accent/40">
                      <span className="w-4 h-4 rounded-full border" style={{ backgroundColor: l.color }} />
                      <span className="text-sm flex-1">{l.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { onReload(); onOpenChange(false) }}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── ContactsPane ────────────────────────────────────────────────────────────

function ContactsPane({ me, maskPhone }: { me: MeResponse; maskPhone: boolean }) {
  const [contacts, setContacts] = useState<ContactListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedDetail, setSelectedDetail] = useState<any>(null)
  const [labelId, setLabelId] = useState("all")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: "30" })
      if (search) params.set("search", search)
      if (labelId !== "all") params.set("labelId", labelId)
      const d = await api.get<{ contacts: ContactListItem[]; total: number; totalPages: number }>(`/api/v1/inbox/contacts?${params}`)
      setContacts(d.contacts || [])
      setTotalPages(d.totalPages || 1)
    } catch (err: any) { toast.error(err.message) } finally { setLoading(false) }
  }, [page, search, labelId])

  useEffect(() => { load() }, [load])

  const openContact = async (c: ContactListItem) => {
    setSelectedId(c.id)
    try {
      const d = await api.get<{ contact: any }>(`/api/v1/inbox/contacts/${c.id}`)
      setSelectedDetail(d.contact)
    } catch (err: any) {
      toast.error(err.message)
      setSelectedId(null)
    }
  }

  return (
    <div className="flex flex-col md:flex-row gap-3 md:gap-4 h-[calc(100vh-220px)] min-h-[500px]">
      <div className={cn("flex-1 md:flex-none md:w-2/5 lg:w-[38%] xl:w-1/3 flex flex-col min-h-0 rounded-lg border bg-card overflow-hidden", selectedId && "hidden md:flex")} aria-label="Contact list">
        <div className="p-3 border-b shrink-0 space-y-2 bg-background">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
              <Input
                placeholder="Search contacts…"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1) }}
                onKeyDown={(e) => e.key === "Enter" && load()}
                className="pl-9 h-9 text-sm"
                aria-label="Search contacts"
              />
            </div>
            <Select value={labelId} onValueChange={(v) => { setLabelId(v); setPage(1) }}>
              <SelectTrigger className="w-32 h-9 text-xs" aria-label="Label filter"><SelectValue placeholder="Label" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All labels</SelectItem>
                <LabelsForFilter onLoad={async (set) => {
                  try {
                    const d = await api.get<{ labels: Label[] }>("/api/v1/inbox/labels")
                    set(d.labels || [])
                  } catch {}
                }} />
              </SelectContent>
            </Select>
          </div>
        </div>
        <ScrollArea className="flex-1 min-h-0">
          {loading ? (
            <div className="p-4 space-y-2">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-16 rounded-lg bg-muted/40 animate-pulse" />)}</div>
          ) : contacts.length === 0 ? (
            <div className="text-center py-12 px-4">
              <UsersIcon className="w-10 h-10 mx-auto text-muted-foreground/40 mb-3" />
              <div className="text-sm text-muted-foreground">No contacts yet. They appear once a customer has a conversation.</div>
            </div>
          ) : (
            <ul className="divide-y">
              {contacts.map((c) => (
                <li
                  key={c.id}
                  className={cn("flex items-start gap-2 p-3 cursor-pointer transition-colors hover:bg-accent/40 border-l-2", selectedId === c.id ? "bg-brand/5 border-l-brand" : "border-l-transparent")}
                  onClick={() => openContact(c)}
                >
                  <Avatar className="w-9 h-9 mt-0.5">
                    <AvatarFallback className="bg-brand/10 text-brand text-xs">{initials(c.name || c.handle || c.phone || "?")}</AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className="text-sm font-medium truncate">{c.name || c.handle || c.phone || "Unknown contact"}</span>
                      {c.lastConversationAt && <span className="ml-auto text-[10px] text-muted-foreground shrink-0">{timeAgo(c.lastConversationAt)}</span>}
                    </div>
                    <div className="flex flex-col gap-0.5 text-[10px] text-muted-foreground">
                      {c.phone && <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" />{c.phone}</span>}
                      {c.email && <span className="inline-flex items-center gap-1"><Mail className="w-3 h-3" />{c.email}</span>}
                      {c.handle && <span className="inline-flex items-center gap-1"><Hash className="w-3 h-3" />{c.handle}</span>}
                    </div>
                    {c.labels.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {c.labels.slice(0, 4).map((l) => <LabelChip key={l.id} label={l} />)}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
        {totalPages > 1 && (
          <div className="border-t p-2 flex items-center justify-between shrink-0">
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="w-3.5 h-3.5" /> Prev</Button>
            <span className="text-[10px] text-muted-foreground">Page {page} / {totalPages}</span>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Next <ChevronRight className="w-3.5 h-3.5" /></Button>
          </div>
        )}
      </div>
      <div className={cn("flex-1 min-h-0 flex flex-col rounded-lg border bg-card overflow-hidden", !selectedId && "hidden md:flex")}>
        {selectedId && selectedDetail ? (
          <ContactDetailPane
            key={selectedDetail.id}
            contact={selectedDetail}
            onBack={() => { setSelectedId(null); setSelectedDetail(null) }}
            maskPhone={maskPhone}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="text-center">
              <UsersIcon className="w-12 h-12 mx-auto text-muted-foreground/30 mb-3" />
              <div className="text-sm text-muted-foreground">Select a contact to view their conversations + details</div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function ContactDetailPane({ contact, onBack, maskPhone }: { contact: any; onBack: () => void; maskPhone: boolean }) {
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-3 border-b shrink-0 space-y-2 bg-background">
        <div className="flex items-start gap-2">
          <Button variant="ghost" size="sm" className="md:hidden -ml-2 h-9 w-9 p-0 shrink-0" onClick={onBack} aria-label="Back to contacts">
            <ArrowLeft className="w-4 h-4" />
          </Button>
          <Avatar className="w-10 h-10">
            <AvatarFallback className="bg-brand/10 text-brand">{initials(contact.name || contact.handle || contact.phone || "?")}</AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-sm truncate">{contact.name || contact.handle || "Unknown contact"}</div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground mt-0.5">
              {contact.phone && <span className="inline-flex items-center gap-1"><Phone className="w-3 h-3" />{contact.phone}</span>}
              {contact.email && <span className="inline-flex items-center gap-1"><Mail className="w-3 h-3" />{contact.email}</span>}
              {contact.handle && <span className="inline-flex items-center gap-1"><Hash className="w-3 h-3" />{contact.handle}</span>}
            </div>
          </div>
        </div>
        {contact.labels?.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {contact.labels.map((l: Label) => <LabelChip key={l.id} label={l} />)}
          </div>
        )}
        {maskPhone && contact.phone && (
          <div className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 inline-flex items-center gap-1 w-fit">
            <EyeOff className="w-3 h-3" /> Phone numbers are masked for your scope
          </div>
        )}
      </div>
      <ScrollArea className="flex-1 min-h-0">
        <div className="p-4 space-y-4">
          {contact.notes && (
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">Notes</div>
              <div className="text-sm bg-muted/30 rounded-md p-3 whitespace-pre-wrap">{contact.notes}</div>
            </div>
          )}
          {contact.customFields && Object.keys(contact.customFields).length > 0 && (
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">Custom fields</div>
              <ul className="text-sm space-y-1">
                {Object.entries(contact.customFields).map(([k, v]) => (
                  <li key={k} className="flex gap-2"><span className="font-medium text-muted-foreground">{k}:</span><span>{String(v)}</span></li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <div className="text-xs font-medium text-muted-foreground mb-2">Linked conversations ({contact.conversations?.length || 0})</div>
            {contact.conversations?.length ? (
              <ul className="space-y-1.5">
                {contact.conversations.map((c: any) => {
                  const bucket = channelBucket(c.channel)
                  return (
                    <li key={c.id} className="flex items-center gap-2 p-2 rounded-md border hover:bg-accent/40">
                      <ChannelIcon bucket={bucket} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm truncate">{channelLongLabel(bucket, c.connectedChannel)}</div>
                        <div className="text-[10px] text-muted-foreground">{c.messageCount} messages · {timeAgo(c.lastMessageAt)}</div>
                      </div>
                      {c.escalated && <Badge variant="destructive" className="text-[9px] h-4 px-1.5 py-0">Escalated</Badge>}
                      {c.resolved && <Badge className="bg-green-100 text-green-700 text-[9px] h-4 px-1.5 py-0">Resolved</Badge>}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="text-sm text-muted-foreground">No linked conversations visible to you.</div>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}
