"use client"

import { useEffect, useState } from "react"
import { MessageSquare, Search, Filter, Flag, CheckCircle2, ChevronRight, X } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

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

export function ConversationsTab() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [channel, setChannel] = useState("all")
  const [escalatedOnly, setEscalatedOnly] = useState(false)
  const [selected, setSelected] = useState<Conversation | null>(null)
  const [thread, setThread] = useState<any[] | null>(null)

  const load = () => {
    setLoading(true)
    const params = new URLSearchParams({ pageSize: "50" })
    if (search) params.set("search", search)
    if (channel !== "all") params.set("channel", channel)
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
                <SelectTrigger className="w-32 h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All channels</SelectItem>
                  <SelectItem value="whatsapp">WhatsApp</SelectItem>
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
              {conversations.map((c) => (
                <button key={c.id} onClick={() => openConversation(c)} className="w-full flex items-center gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors text-left">
                  <div className={`flex items-center justify-center w-9 h-9 rounded-full text-xs ${c.channel === "whatsapp" ? "bg-green-100 text-green-700" : "bg-secondary"}`}>
                    {c.channel === "whatsapp" ? "WA" : c.channel === "demo" ? "D" : "W"}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium truncate">{c.preview || "No preview"}</span>
                      {c.escalated && <Badge variant="destructive" className="text-[10px]">Escalated</Badge>}
                      {c.resolved && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[10px]">Resolved</Badge>}
                    </div>
                    <div className="text-xs text-muted-foreground flex items-center gap-2">
                      <span>{c.chatbotName}</span>
                      <span>·</span>
                      <span>{c.messageCount} messages</span>
                      <span>·</span>
                      <span>{new Date(c.lastMessageAt).toLocaleString()}</span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Thread dialog */}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4" /> Conversation
              {selected?.escalated && <Badge variant="destructive" className="text-[10px]">Escalated</Badge>}
              {selected?.resolved && <Badge className="bg-green-100 text-green-700 text-[10px]">Resolved</Badge>}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-4 space-y-3 scroll-thin">
            {!thread ? (
              <div className="text-sm text-muted-foreground animate-pulse">Loading messages…</div>
            ) : thread.length === 0 ? (
              <div className="text-sm text-muted-foreground">No messages found.</div>
            ) : (
              thread.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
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
