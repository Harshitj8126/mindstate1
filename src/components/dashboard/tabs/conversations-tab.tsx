"use client"

import { useEffect, useState } from "react"
import {
  MessageSquare, Search, Filter, Flag, CheckCircle2, ChevronRight,
  MessageCircle, Instagram, Globe, Smartphone,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { api, ApiError } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

interface Conversation {
  id: string
  channel: string
  sessionId: string
  startedAt: string
  lastMessageAt: string
  messageCount: number
  escalated: boolean
  resolved: boolean
  chatbotName: string
  preview: string
}

// Channel metadata returned by the Phase 1 channels API. Used to label each
// conversation with the connected WhatsApp number / Instagram username.
interface ChannelMeta {
  id: string
  type: "whatsapp" | "instagram" | "website"
  status: string
  phoneNumber?: string
  username?: string
  label?: string
}

// ─── Channel icon + label helpers ────────────────────────────────────────────

// Map a raw `channel` string (as stored on the Conversation row) into one of
// four display buckets: whatsapp, whatsapp_qr, instagram, website, demo.
// The Phase 1 backend may store either "whatsapp" (official Business API) or
// "whatsapp_qr" (the new QR-linked number). Both render with the same WhatsApp
// icon; whatsapp_qr additionally surfaces the connected phone number.
function channelBucket(raw: string): "whatsapp" | "whatsapp_qr" | "instagram" | "website" | "demo" {
  if (raw === "whatsapp_qr") return "whatsapp_qr"
  if (raw === "instagram") return "instagram"
  if (raw === "whatsapp") return "whatsapp"
  if (raw === "widget" || raw === "website") return "website"
  return "demo"
}

function ChannelIcon({ bucket }: { bucket: ReturnType<typeof channelBucket> }) {
  switch (bucket) {
    case "whatsapp":
    case "whatsapp_qr":
      return (
        <div className="flex items-center justify-center w-9 h-9 rounded-full text-xs font-medium bg-green-100 text-green-700 shrink-0">
          <MessageCircle className="w-4 h-4" />
        </div>
      )
    case "instagram":
      return (
        <div className="flex items-center justify-center w-9 h-9 rounded-full text-xs font-medium bg-pink-50 text-pink-700 shrink-0">
          <Instagram className="w-4 h-4" />
        </div>
      )
    case "website":
      return (
        <div className="flex items-center justify-center w-9 h-9 rounded-full text-xs font-medium bg-brand/10 text-brand shrink-0">
          <Globe className="w-4 h-4" />
        </div>
      )
    default:
      return (
        <div className="flex items-center justify-center w-9 h-9 rounded-full text-xs font-medium bg-secondary text-muted-foreground shrink-0">
          D
        </div>
      )
  }
}

function channelShortLabel(bucket: ReturnType<typeof channelBucket>): string {
  switch (bucket) {
    case "whatsapp":
      return "WhatsApp"
    case "whatsapp_qr":
      return "WhatsApp"
    case "instagram":
      return "Instagram"
    case "website":
      return "Website"
    default:
      return "Demo"
  }
}

// Build the long-form label shown in the conversation row + thread dialog
// header. Examples:
//   "WhatsApp — +91 98765 43210"
//   "Instagram — @business_name"
//   "Website"
//   "Demo"
function channelLongLabel(
  bucket: ReturnType<typeof channelBucket>,
  channels: ChannelMeta[]
): string {
  if (bucket === "whatsapp_qr") {
    // Find any connected WhatsApp channel and use its phone number.
    const wa = channels.find((c) => c.type === "whatsapp" && c.phoneNumber)
    if (wa?.phoneNumber) {
      return `WhatsApp — ${formatPhone(wa.phoneNumber)}`
    }
    return "WhatsApp (QR-linked)"
  }
  if (bucket === "whatsapp") {
    return "WhatsApp (Business API)"
  }
  if (bucket === "instagram") {
    const ig = channels.find((c) => c.type === "instagram" && c.username)
    if (ig?.username) return `Instagram — @${ig.username}`
    return "Instagram"
  }
  if (bucket === "website") return "Website"
  return "Demo"
}

function formatPhone(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, "")
  if (digits.length >= 10) {
    const cc = digits.length > 10 ? digits.slice(0, digits.length - 10) : "91"
    const main = digits.slice(digits.length - 10)
    return `+${cc} ${main.slice(0, 5)} ${main.slice(5)}`
  }
  return raw
}

function is404(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404
}

// ─── ConversationsTab ────────────────────────────────────────────────────────

export function ConversationsTab() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [channels, setChannels] = useState<ChannelMeta[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [channel, setChannel] = useState("all")
  const [escalatedOnly, setEscalatedOnly] = useState(false)
  const [selected, setSelected] = useState<Conversation | null>(null)
  const [thread, setThread] = useState<any[] | null>(null)

  // Load connected channels once so conversation rows can show the
  // connected-channel label (phone number / IG username) alongside the
  // channel type. If the Phase 1 backend isn't built yet (404), we silently
  // fall back to the generic channel-type label.
  useEffect(() => {
    api
      .get<{ channels: ChannelMeta[] }>("/api/v1/channels")
      .then((d) => setChannels(d.channels || []))
      .catch(() => {})
  }, [])

  const load = () => {
    setLoading(true)
    const params = new URLSearchParams({ pageSize: "50" })
    if (search) params.set("search", search)
    if (channel !== "all") {
      // Map filter buckets back to raw `channel` values the API understands.
      if (channel === "whatsapp_qr") params.set("channel", "whatsapp_qr")
      else if (channel === "instagram") params.set("channel", "instagram")
      else params.set("channel", channel)
    }
    if (escalatedOnly) params.set("escalated", "true")
    api.get<{ conversations: Conversation[] }>(`/api/v1/conversations?${params}`).then((d) => setConversations(d.conversations)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [channel, escalatedOnly])

  const openConversation = async (c: Conversation) => {
    setSelected(c)
    setThread(null)
    try {
      const res = await api.get<{ conversation: { messages: any[] } }>(`/api/v1/conversations/${c.id}`)
      setThread(res.conversation.messages)
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const markResolved = async (c: Conversation) => {
    try {
      await api.patch(`/api/v1/conversations/${c.id}`, { resolved: true })
      toast.success("Marked as resolved")
      load()
      setSelected(null)
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <CardTitle className="text-base flex items-center gap-2"><MessageSquare className="w-4 h-4" /> Conversations ({conversations.length})</CardTitle>
            <div className="flex gap-2 flex-wrap">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && load()} className="pl-9 w-48 h-8 text-sm" />
              </div>
              <Select value={channel} onValueChange={setChannel}>
                <SelectTrigger className="w-36 h-8 text-sm"><Filter className="w-3.5 h-3.5 mr-1.5" /><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All channels</SelectItem>
                  <SelectItem value="whatsapp">WhatsApp (Business API)</SelectItem>
                  <SelectItem value="whatsapp_qr">WhatsApp (QR-linked)</SelectItem>
                  <SelectItem value="instagram">Instagram</SelectItem>
                  <SelectItem value="widget">Website</SelectItem>
                  <SelectItem value="demo">Demo</SelectItem>
                </SelectContent>
              </Select>
              <Button variant={escalatedOnly ? "default" : "outline"} size="sm" className="h-8" onClick={() => setEscalatedOnly(!escalatedOnly)}>
                <Flag className="w-3.5 h-3.5 mr-1" /> Escalated
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading conversations…</div>
          ) : conversations.length === 0 ? (
            <div className="text-center py-10">
              <MessageSquare className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
              <div className="text-sm text-muted-foreground">No conversations yet. Once customers message your chatbot, they'll appear here.</div>
            </div>
          ) : (
            <div className="space-y-2 max-h-[600px] overflow-y-auto scroll-thin">
              {conversations.map((c) => {
                const bucket = channelBucket(c.channel)
                const longLabel = channelLongLabel(bucket, channels)
                return (
                  <button
                    key={c.id}
                    onClick={() => openConversation(c)}
                    className="w-full flex items-center gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors text-left"
                  >
                    <ChannelIcon bucket={bucket} />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium truncate">{c.preview || "No preview"}</span>
                        {c.escalated && <Badge variant="destructive" className="text-[10px]">Escalated</Badge>}
                        {c.resolved && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[10px]">Resolved</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1 truncate">
                          <Smartphone className="w-3 h-3 shrink-0" />
                          <span className="truncate">{longLabel}</span>
                        </span>
                        <span>·</span>
                        <span>{c.chatbotName}</span>
                        <span>·</span>
                        <span>{c.messageCount} messages</span>
                        <span>·</span>
                        <span>{new Date(c.lastMessageAt).toLocaleString()}</span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  </button>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Thread dialog */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              {selected && <ChannelIcon bucket={channelBucket(selected.channel)} />}
              <MessageSquare className="w-4 h-4" />
              <span>Conversation</span>
              {selected && (
                <Badge variant="outline" className="ml-1 text-[10px] gap-1">
                  {channelLongLabel(channelBucket(selected.channel), channels)}
                </Badge>
              )}
              {selected?.escalated && <Badge variant="destructive" className="text-[10px]">Escalated</Badge>}
              {selected?.resolved && <Badge className="bg-green-100 text-green-700 text-[10px]">Resolved</Badge>}
            </DialogTitle>
            {selected && (
              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                <span className="font-mono">{selected.sessionId.slice(0, 12)}…</span>
                <span>·</span>
                <span>{selected.chatbotName}</span>
                <span>·</span>
                <span>{selected.messageCount} messages</span>
                <span>·</span>
                <span>started {new Date(selected.startedAt).toLocaleString()}</span>
              </div>
            )}
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-4 space-y-3 scroll-thin">
            {!thread ? (
              <div className="text-sm text-muted-foreground animate-pulse">Loading messages…</div>
            ) : thread.length === 0 ? (
              <div className="text-sm text-muted-foreground">No messages found.</div>
            ) : (
              thread.map((m) => (
                <div key={m.id} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                  <div className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm ${m.role === "user" ? "bg-foreground text-background" : "bg-secondary"}`}>
                    <div>{m.content}</div>
                    {m.role === "assistant" && (
                      <div className="text-[10px] opacity-60 mt-1">
                        {m.modelUsed} · {m.responseMs}ms {m.cacheHit ? "· ⚡cached" : ""}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
          {selected && !selected.resolved && (
            <div className="border-t p-3 flex justify-end">
              <Button size="sm" onClick={() => markResolved(selected)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                <CheckCircle2 className="w-4 h-4 mr-1" /> Mark as resolved
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Re-export for any callers that need the channel-label helpers (e.g. embed
// share, future analytics tab). Tree-shaken if unused.
export { channelBucket, channelLongLabel, channelShortLabel }
