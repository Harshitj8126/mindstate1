"use client"

import { useEffect, useState, useCallback, useRef } from "react"
import {
  Command, Send, Bot, Sparkles, Clock, CheckCircle2, XCircle, Loader2,
  Zap, Brain, MessageSquare, TrendingUp, RefreshCw, ChevronRight, Lightbulb,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Types ──────────────────────────────────────────────────────────────────
interface OwnerCommand {
  id: string
  rawCommand: string
  parsedIntent: string
  parsedParams: string | null
  status: string
  result: string | null
  createdAt: string
}

// ─── Constants ──────────────────────────────────────────────────────────────
const INTENT_META: Record<string, { label: string; icon: any; color: string }> = {
  broadcast: { label: "Broadcast", icon: MessageSquare, color: "bg-blue-100 text-blue-700" },
  reminder: { label: "Reminder", icon: Clock, color: "bg-purple-100 text-purple-700" },
  insight: { label: "Insight", icon: Brain, color: "bg-green-100 text-green-700" },
  report: { label: "Report", icon: TrendingUp, color: "bg-amber-100 text-amber-700" },
  reorder: { label: "Reorder", icon: TrendingUp, color: "bg-orange-100 text-orange-700" },
  query: { label: "Query", icon: Lightbulb, color: "bg-gray-100 text-gray-700" },
  unknown: { label: "Unknown", icon: Command, color: "bg-gray-100 text-gray-500" },
  proactive_run: { label: "Proactive", icon: Zap, color: "bg-pink-100 text-pink-700" },
}

const STATUS_META: Record<string, { label: string; color: string; icon: any }> = {
  parsed: { label: "Parsed", color: "bg-gray-100 text-gray-600", icon: Clock },
  executing: { label: "Executing", color: "bg-purple-100 text-purple-700", icon: Loader2 },
  completed: { label: "Completed", color: "bg-green-100 text-green-700", icon: CheckCircle2 },
  failed: { label: "Failed", color: "bg-red-100 text-red-700", icon: XCircle },
}

const EXAMPLE_COMMANDS = [
  "Send today's special Gajar Halwa ₹80 to all",
  "Send Diwali greeting with 20% off to all",
  "Generate daily insight",
  "Remind at-risk customers to come back",
  "Check inventory and reorder fast-movers",
  "Send promo: 15% off till Sunday to VIP",
]

// ─── Main Tab ──────────────────────────────────────────────────────────────────
export function OwnerCommandsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [commands, setCommands] = useState<OwnerCommand[]>([])
  const [loading, setLoading] = useState(true)
  const [input, setInput] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [preview, setPreview] = useState<{ intent: string; params: Record<string, any> } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ commands: OwnerCommand[] }>("/api/v1/ops/commands?limit=50").then((d) => setCommands(d.commands || [])).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleParse = (text: string) => {
    // Show a client-side preview of the parsed intent (without executing)
    // Real parsing happens server-side — this is a UX hint.
    setInput(text)
  }

  const handleSubmit = async () => {
    if (!input.trim()) {
      toast.error("Type a command first")
      inputRef.current?.focus()
      return
    }
    setSubmitting(true)
    setPreview(null)
    try {
      const res = await api.post<{ command: OwnerCommand; intent: string; params: Record<string, any>; status: string; result: string | null }>(
        "/api/v1/ops/commands",
        { command: input, execute: true }
      )
      toast.success(`Command parsed as "${res.intent}" — ${res.status}`)
      setPreview({ intent: res.intent, params: res.params })
      setInput("")
      onRefresh()
      load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleParseOnly = async () => {
    if (!input.trim()) {
      toast.error("Type a command first")
      inputRef.current?.focus()
      return
    }
    setSubmitting(true)
    try {
      const res = await api.post<{ command: OwnerCommand; intent: string; params: Record<string, any> }>(
        "/api/v1/ops/commands",
        { command: input, execute: false }
      )
      setPreview({ intent: res.intent, params: res.params })
      toast.success(`Parsed intent: ${res.intent}`)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const stats = {
    total: commands.length,
    completed: commands.filter((c) => c.status === "completed").length,
    failed: commands.filter((c) => c.status === "failed").length,
    executing: commands.filter((c) => c.status === "executing" || c.status === "parsed").length,
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Command className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Owner Commands</div>
              <div className="text-sm text-muted-foreground">Tell your AI Employee what to do — in plain English. The AI parses intent, plans the action, and executes after your approval.</div>
            </div>
          </div>
          <Button onClick={load} variant="outline" disabled={loading}>
            <RefreshCw className={cn("w-4 h-4 mr-2", loading && "animate-spin")} />
            Refresh
          </Button>
        </CardContent>
      </Card>

      {/* Command input bar */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-brand shrink-0" />
            <Input
              ref={inputRef}
              value={input}
              onChange={(e) => handleParse(e.target.value)}
              onKeyDown={handleKey}
              placeholder="e.g. Send today's special to all customers"
              className="flex-1 text-sm h-10"
              autoFocus
            />
            <Button onClick={handleParseOnly} variant="outline" disabled={submitting || !input.trim()}>
              <Sparkles className={cn("w-4 h-4 mr-2", submitting && "animate-pulse")} />
              Parse
            </Button>
            <Button onClick={handleSubmit} disabled={submitting || !input.trim()} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {submitting ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
              Execute
            </Button>
          </div>

          {/* Parsed preview */}
          {preview && (
            <div className="rounded-lg border bg-secondary/30 p-3 space-y-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Sparkles className="w-3.5 h-3.5" /> Parsed intent (server-side):
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {(() => {
                  const meta = INTENT_META[preview.intent] || INTENT_META.unknown
                  const Icon = meta.icon
                  return <Badge className={cn("text-[10px]", meta.color)}><Icon className="w-3 h-3 mr-1" />{meta.label}</Badge>
                })()}
                {Object.entries(preview.params || {}).slice(0, 6).map(([k, v]) => (
                  <Badge key={k} variant="outline" className="text-[10px]">
                    {k}: {typeof v === "string" ? v.slice(0, 30) : JSON.stringify(v).slice(0, 30)}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Example commands */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wide">Try:</span>
            {EXAMPLE_COMMANDS.map((ex) => (
              <button
                key={ex}
                onClick={() => { setInput(ex); inputRef.current?.focus() }}
                className="text-[11px] px-2 py-1 rounded-full border bg-background hover:bg-accent text-muted-foreground transition-colors"
              >
                {ex}
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Commands" value={stats.total} icon={Command} accent />
        <StatCard label="Completed" value={stats.completed} icon={CheckCircle2} />
        <StatCard label="In Progress" value={stats.executing} icon={Loader2} />
        <StatCard label="Failed" value={stats.failed} icon={XCircle} />
      </div>

      {/* Command history */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="w-4 h-4" /> Command History
          </CardTitle>
        </CardHeader>
        <CardContent className="max-h-[480px] overflow-y-auto scroll-thin">
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading command history…</div>
          ) : commands.length === 0 ? (
            <div className="text-sm text-muted-foreground text-center py-8">
              <Command className="w-8 h-8 mx-auto mb-2 opacity-50" />
              No commands yet. Type a natural-language command above (e.g. "send today's special to all") and the AI will execute it.
            </div>
          ) : (
            <div className="space-y-2">
              {commands.map((c) => {
                const intentMeta = INTENT_META[c.parsedIntent] || INTENT_META.unknown
                const IntentIcon = intentMeta.icon
                const statusMeta = STATUS_META[c.status] || STATUS_META.parsed
                const StatusIcon = statusMeta.icon
                const params: Record<string, any> = c.parsedParams ? safeParseJSON(c.parsedParams) : {}
                return (
                  <div key={c.id} className="flex items-start gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors">
                    <div className={cn("flex items-center justify-center w-8 h-8 rounded-lg shrink-0", intentMeta.color)}>
                      <IntentIcon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">"{c.rawCommand}"</div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            <Badge variant="secondary" className="text-[10px]">{intentMeta.label}</Badge>
                            <Badge className={cn("text-[10px]", statusMeta.color)}>
                              <StatusIcon className={cn("w-3 h-3 mr-1", c.status === "executing" && "animate-spin")} />
                              {statusMeta.label}
                            </Badge>
                            {Object.entries(params).slice(0, 4).map(([k, v]) => (
                              <Badge key={k} variant="outline" className="text-[10px]">
                                {k}: {typeof v === "string" ? v.slice(0, 24) : JSON.stringify(v).slice(0, 24)}
                              </Badge>
                            ))}
                          </div>
                          {c.result && (
                            <div className={cn(
                              "mt-2 text-xs p-2 rounded",
                              c.status === "completed" ? "bg-green-50 text-green-700" :
                              c.status === "failed" ? "bg-red-50 text-red-700" : "bg-secondary/50"
                            )}>
                              {c.result}
                            </div>
                          )}
                          <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {new Date(c.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                          </div>
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 mt-1" />
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Helper ──────────────────────────────────────────────────────────────────
function safeParseJSON(s: string): Record<string, any> {
  try { return JSON.parse(s) as Record<string, any> } catch { return {} }
}
