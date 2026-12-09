"use client"

import { useEffect, useState, useRef, useCallback } from "react"
import { Bot, Send, Sparkles, Clock, Eye, MessageSquare, Pause, Play, Zap, Trash2, History, Loader2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ScrollArea } from "@/components/ui/scroll-area"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

interface AIAgentConfig {
  id: string
  agentName: string
  agentRole: string | null
  activationMode: string
  responseDelaySec: number
  cooldownSec: number
  isActive: boolean
}

interface AssistantMessage {
  role: "user" | "assistant"
  content: string
  timestamp: string
  actionTaken?: string
  actionResult?: string
}

interface AssistantSession {
  id: string
  title: string | null
  messages: AssistantMessage[]
  createdAt: string
  updatedAt: string
}

export function AIAgentTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  return (
    <div className="space-y-6">
      <Tabs defaultValue="agent">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="agent" className="flex items-center gap-1.5">
            <Bot className="w-4 h-4" /> AI Agent
          </TabsTrigger>
          <TabsTrigger value="assistant" className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4" /> Ask AI Assistant
          </TabsTrigger>
        </TabsList>
        <TabsContent value="agent" className="space-y-4">
          <AgentConfigSection />
        </TabsContent>
        <TabsContent value="assistant" className="space-y-4">
          <InternalAssistantSection />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Agent Config Section ─────────────────────────────────────────────────
function AgentConfigSection() {
  const [config, setConfig] = useState<AIAgentConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<{ config: AIAgentConfig }>("/api/v1/ai-agent/config")
      setConfig(data.config)
    } catch { toast.error("Failed to load AI agent config") }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const handleSave = async () => {
    if (!config) return
    setSaving(true)
    try {
      await api.post("/api/v1/ai-agent/config", {
        agentName: config.agentName,
        agentRole: config.agentRole,
        activationMode: config.activationMode,
        responseDelaySec: config.responseDelaySec,
        cooldownSec: config.cooldownSec,
        isActive: config.isActive,
      })
      toast.success("AI Agent settings saved")
    } catch { toast.error("Failed to save settings") }
    finally { setSaving(false) }
  }

  if (loading || !config) return <div className="text-sm text-muted-foreground animate-pulse">Loading AI Agent settings…</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Bot className="w-4 h-4" /> Customer-Facing AI Persona
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="agentName">AI Assistant Name (shown to customers)</Label>
            <Input id="agentName" value={config.agentName} onChange={(e) => setConfig({ ...config, agentName: e.target.value })} placeholder="e.g. Sharma AI, Biryani Bot" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agentRole">Role & Personality Description</Label>
            <Textarea id="agentRole" value={config.agentRole || ""} onChange={(e) => setConfig({ ...config, agentRole: e.target.value })} placeholder="e.g. Friendly restaurant assistant who knows the menu, helps with orders, and escalates complaints to the manager." rows={3} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Zap className="w-4 h-4" /> Activation & Timing
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label>Activation Mode</Label>
            <Select value={config.activationMode} onValueChange={(v) => setConfig({ ...config, activationMode: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="on_by_default">On by default (AI replies to all new conversations; can be turned off per chat)</SelectItem>
                <SelectItem value="off_by_default">Off by default (AI only responds when manually turned on per chat)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="delay">Response Delay (seconds)</Label>
              <Input id="delay" type="number" min={0} max={60} value={config.responseDelaySec} onChange={(e) => setConfig({ ...config, responseDelaySec: parseInt(e.target.value) || 0 })} />
              <p className="text-[11px] text-muted-foreground">Time to wait before AI replies — gives humans first chance to respond</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cooldown">Cool-down After Teammate Reply (seconds)</Label>
              <Input id="cooldown" type="number" min={30} max={3600} value={config.cooldownSec} onChange={(e) => setConfig({ ...config, cooldownSec: parseInt(e.target.value) || 300 })} />
              <p className="text-[11px] text-muted-foreground">After a teammate replies, AI pauses for this long before resuming</p>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label htmlFor="active">AI Agent Active</Label>
              <p className="text-[11px] text-muted-foreground">Master switch — when off, AI never responds</p>
            </div>
            <Switch checked={config.isActive} onCheckedChange={(v) => setConfig({ ...config, isActive: v })} />
          </div>
        </CardContent>
      </Card>

      <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
        {saving ? "Saving…" : "Save Settings"}
      </Button>
    </div>
  )
}

// ─── Internal Assistant Section ──────────────────────────────────────────
function InternalAssistantSection() {
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<AssistantSession[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const loadSessions = useCallback(async () => {
    try {
      const data = await api.get<{ sessions: AssistantSession[] }>("/api/v1/internal-assistant/sessions")
      setSessions(data.sessions || [])
    } catch {}
  }, [])

  useEffect(() => { loadSessions() }, [loadSessions])

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages])

  const send = async () => {
    const text = input.trim()
    if (!text || loading) return
    const userMsg: AssistantMessage = { role: "user", content: text, timestamp: new Date().toISOString() }
    setMessages((prev) => [...prev, userMsg])
    setInput("")
    setLoading(true)
    try {
      const res = await api.post<{ response: string; actionTaken?: string; actionResult?: string; needsMoreInfo?: boolean; sessionId?: string }>("/api/v1/internal-assistant", {
        text,
        sessionId,
      })
      if (res.sessionId) setSessionId(res.sessionId)
      const assistantMsg: AssistantMessage = {
        role: "assistant",
        content: res.response,
        timestamp: new Date().toISOString(),
        actionTaken: res.actionTaken,
        actionResult: res.actionResult,
      }
      setMessages((prev) => [...prev, assistantMsg])
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to get response")
      setMessages((prev) => [...prev, { role: "assistant", content: "Sorry, I encountered an error. Please try again.", timestamp: new Date().toISOString() }])
    } finally {
      setLoading(false)
    }
  }

  const loadSession = async (sid: string) => {
    try {
      const data = await api.get<{ session: AssistantSession }>(`/api/v1/internal-assistant/sessions/${sid}`)
      if (data.session) {
        setMessages(data.session.messages || [])
        setSessionId(sid)
        setShowHistory(false)
      }
    } catch { toast.error("Failed to load session") }
  }

  const deleteSession = async (sid: string) => {
    try {
      await api.delete(`/api/v1/internal-assistant/sessions/${sid}`)
      toast.success("Session deleted")
      loadSessions()
    } catch { toast.error("Failed to delete session") }
  }

  const startNewSession = () => {
    setMessages([])
    setSessionId(null)
  }

  const examples = [
    "Create a ticket whenever a message is flagged",
    "Auto-reply when messages contain 'complaint'",
    "Auto-reply outside business hours",
    "Assign new chats round robin",
    "Flag messages containing 'urgent'",
    "Find messages related to 'refund'",
    "Show me ticket volume for this week",
  ]

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between">
            <span className="flex items-center gap-2"><Sparkles className="w-4 h-4" /> Ask AI Assistant</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={startNewSession}>
                <MessageSquare className="w-3.5 h-3.5 mr-1" /> New
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowHistory(!showHistory)}>
                <History className="w-3.5 h-3.5 mr-1" /> History
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {showHistory ? (
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">No past sessions yet</p>
              ) : (
                sessions.map((s) => (
                  <div key={s.id} className="flex items-center justify-between p-3 rounded-lg border hover:border-brand/40 transition-colors">
                    <button onClick={() => loadSession(s.id)} className="text-left flex-1 min-w-0">
                      <div className="font-medium text-sm truncate">{s.title || "Untitled session"}</div>
                      <div className="text-[11px] text-muted-foreground">{new Date(s.updatedAt).toLocaleString("en-IN")}</div>
                    </button>
                    <Button variant="ghost" size="sm" onClick={() => deleteSession(s.id)}>
                      <Trash2 className="w-3.5 h-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <div ref={scrollRef} className="space-y-3 max-h-[50vh] overflow-y-auto mb-4 min-h-[200px]">
                {messages.length === 0 ? (
                  <div className="text-center py-8 space-y-4">
                    <Sparkles className="w-8 h-8 mx-auto text-brand/50" />
                    <div>
                      <p className="font-medium text-sm">Ask me anything about your business</p>
                      <p className="text-xs text-muted-foreground mt-1">Build automation rules, draft replies, find messages, run reports</p>
                    </div>
                    <div className="flex flex-wrap gap-2 justify-center max-w-lg mx-auto">
                      {examples.map((ex) => (
                        <button key={ex} onClick={() => setInput(ex)} className="text-xs px-3 py-1.5 rounded-full bg-brand/5 text-brand border border-brand/20 hover:bg-brand/10 transition-colors">
                          {ex}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((msg, i) => (
                    <div key={i} className={cn("flex", msg.role === "user" ? "justify-end" : "justify-start")}>
                      <div className={cn("max-w-[85%] rounded-2xl px-4 py-2 text-sm", msg.role === "user" ? "bg-foreground text-background" : "bg-background border")}>
                        <div className="text-[10px] opacity-60 mb-0.5">{msg.role === "user" ? "You" : "AI Assistant"}</div>
                        <div className="whitespace-pre-wrap">{msg.content}</div>
                        {msg.actionTaken && (
                          <div className="mt-2 pt-2 border-t text-[11px] text-brand">
                            <Sparkles className="w-3 h-3 inline mr-1" />{msg.actionTaken}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
                {loading && (
                  <div className="flex justify-start">
                    <div className="bg-background border rounded-2xl px-4 py-2 text-sm">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2" />Thinking…
                    </div>
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <Input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), send())} placeholder="Ask AI to build a rule, draft a reply, find messages…" disabled={loading} />
                <Button onClick={send} disabled={loading || !input.trim()} className="bg-brand hover:bg-brand/90 text-brand-foreground shrink-0">
                  <Send className="w-4 h-4" />
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
