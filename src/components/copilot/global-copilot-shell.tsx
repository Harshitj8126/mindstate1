"use client"

import { useEffect, useState, useRef, useCallback, useMemo } from "react"
import {
  Sparkles, Send, Loader2, ShieldAlert, Check, X, ArrowUpRight,
  ChevronDown, ChevronRight, Plus, MessageSquare, Command,
} from "lucide-react"
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Textarea } from "@/components/ui/textarea"
import { api, type MeResponse } from "@/lib/api-client"
import { useAppStore, type DashboardTab } from "@/lib/store"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

interface DrawerMessage {
  id: string
  role: "user" | "assistant"
  content: string
  intent?: string | null
  reasoningTrace?: string | null
  actionsTaken?: any[]
  followUpSuggestions?: string[]
}

interface PendingApproval {
  id: string
  sessionId: string
  proposal: {
    command?: string
    preview?: string
    plan?: Array<{ toolSlug: string; args?: any }>
  } | null
  status: string
}

const CONTEXT_PROMPTS: Record<string, string[]> = {
  industry_ops: [
    "Which products are running low on stock?",
    "Show today's operational performance summary",
    "Prepare a reorder plan for low-stock items",
  ],
  finance_gst: [
    "Compare this month's revenue with last month",
    "List unpaid or overdue invoices",
    "Generate a business financial report",
  ],
  conversations: [
    "Summarize open support tickets",
    "Find customers needing follow-up",
    "Create a follow-up ticket for unresolved issues",
  ],
  customers_loyalty: [
    "Find my top 10 customers",
    "Identify dormant customers for a win-back offer",
    "Suggest a targeted loyalty campaign",
  ],
  channels: [
    "Check my ASSET promotion audiences",
    "Draft a festival WhatsApp broadcast",
    "Compare active marketing campaigns",
  ],
  asset: [
    "How many followers and past inquirers can I reach on ASSET?",
    "Check my ASSET promotion wallet balance",
    "Draft a 5% discount promotion for followers",
  ],
  default: [
    "Show me today's business performance",
    "Which products are running low?",
    "Summarize unresolved support tickets",
  ],
}

function deriveWorkspaceContext(
  dashboardTab: DashboardTab,
  businessType: string | undefined,
  explicitContext: ReturnType<typeof useAppStore.getState>["copilotContext"]
) {
  const moduleMap: Record<string, string> = {
    ai_copilot: "ai_command_center",
    industry_ops: "operations_erp",
    asset: "asset_marketplace",
    conversations: "support_inbox",
    customers_loyalty: "crm_loyalty",
    channels: "marketing_channels",
    finance_gst: "finance_gst",
  }
  const derivedModule = explicitContext?.module || moduleMap[dashboardTab] || dashboardTab
  return {
    workspace: explicitContext?.workspace || dashboardTab,
    vertical: explicitContext?.vertical || businessType || "retail",
    module: derivedModule,
    recordId: explicitContext?.recordId,
    recordType: explicitContext?.recordType,
  }
}

export function GlobalCopilotShell({
  me,
  onRefresh,
}: {
  me: MeResponse
  onRefresh: () => void
}) {
  const {
    dashboardTab,
    copilotDrawerOpen,
    setCopilotDrawerOpen,
    copilotDraftPrompt,
    clearCopilotDraft,
    copilotContext,
    setDashboardTab,
  } = useAppStore()

  const [sessionId, setSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<DrawerMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [pendingApprovals, setPendingApprovals] = useState<PendingApproval[]>([])
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null)
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({})
  const scrollRef = useRef<HTMLDivElement>(null)

  const workspaceContext = useMemo(
    () => deriveWorkspaceContext(dashboardTab, me?.tenant?.businessType, copilotContext),
    [dashboardTab, me?.tenant?.businessType, copilotContext]
  )

  const quickPrompts = useMemo(
    () => CONTEXT_PROMPTS[dashboardTab] || CONTEXT_PROMPTS.default,
    [dashboardTab]
  )

  const loadApprovals = useCallback(async () => {
    try {
      const data = await api.get<{ approvals: PendingApproval[] }>("/api/v1/copilot/approvals?status=pending")
      setPendingApprovals(data.approvals || [])
    } catch {
      // non-fatal
    }
  }, [])

  // Global Cmd+K / Ctrl+K shortcut to toggle Central Copilot
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setCopilotDrawerOpen(!useAppStore.getState().copilotDrawerOpen)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [setCopilotDrawerOpen])

  // Load latest session + approvals when drawer opens
  useEffect(() => {
    if (!copilotDrawerOpen) return
    loadApprovals()
    if (!sessionId && messages.length === 0) {
      api
        .get<{ sessions: Array<{ id: string }> }>("/api/v1/ai-copilot/sessions")
        .then(async (res) => {
          const latest = res.sessions?.[0]
          if (latest?.id) {
            setSessionId(latest.id)
            const detail = await api.get<{ messages: DrawerMessage[] }>(
              `/api/v1/ai-copilot/sessions/${latest.id}`
            )
            setMessages(
              (detail.messages || [])
                .filter((m: any) => m.role === "user" || m.role === "assistant")
                .slice(-20)
            )
          }
        })
        .catch(() => {})
    }
  }, [copilotDrawerOpen, sessionId, messages.length, loadApprovals])

  // Live refresh on approval socket events
  useEffect(() => {
    const onApprovalChanged = () => loadApprovals()
    window.addEventListener("copilot:approval:changed", onApprovalChanged)
    return () => window.removeEventListener("copilot:approval:changed", onApprovalChanged)
  }, [loadApprovals])

  // Consume draft prompt injected by contextual buttons
  useEffect(() => {
    if (copilotDrawerOpen && copilotDraftPrompt) {
      setInput(copilotDraftPrompt)
      clearCopilotDraft()
    }
  }, [copilotDrawerOpen, copilotDraftPrompt, clearCopilotDraft])

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
  }, [messages, pendingApprovals])

  const sendCommand = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim()
    if (!text || loading) return

    const optimistic: DrawerMessage = {
      id: `tmp-${Date.now()}`,
      role: "user",
      content: text,
    }
    setMessages((prev) => [...prev, optimistic])
    if (!overrideText) setInput("")
    setLoading(true)
    try {
      const res = await api.post<any>("/api/v1/ai-copilot", {
        command: text,
        sessionId: sessionId ?? undefined,
        modality: "text",
        workspaceContext,
      })
      if (res.sessionId) setSessionId(res.sessionId)
      setMessages((prev) => [
        ...prev,
        {
          id: res.messageId || `asst-${Date.now()}`,
          role: "assistant",
          content: res.response,
          intent: res.intent,
          reasoningTrace: res.reasoningTrace,
          actionsTaken: res.actionsTaken,
          followUpSuggestions: res.followUpSuggestions || [],
        },
      ])
      if (res.pendingApprovalId || res.intent === "pending_approval") {
        loadApprovals()
      }
      if (res.actionsTaken?.length > 0) {
        onRefresh()
      }
    } catch (err: any) {
      toast.error(err?.message || "Copilot request failed")
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `Sorry, I couldn't complete that request: ${err?.message || "Unknown error"}`,
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  const handleApproval = async (id: string, action: "approve" | "reject") => {
    setApprovalBusy(id)
    try {
      const res = await api.post<{ message?: string; execution?: { response?: string } }>(
        `/api/v1/copilot/approvals/${id}/${action}`,
        action === "reject" ? { reason: "Rejected from Central Copilot" } : {}
      )
      toast.success(res.message || `Plan ${action}d`)
      if (res.execution?.response) {
        setMessages((prev) => [
          ...prev,
          { id: `exec-${Date.now()}`, role: "assistant", content: res.execution!.response! },
        ])
      }
      loadApprovals()
      onRefresh()
    } catch (err: any) {
      toast.error(err?.message || `Failed to ${action} plan`)
    } finally {
      setApprovalBusy(null)
    }
  }

  const startNewSession = () => {
    setSessionId(null)
    setMessages([])
  }

  return (
    <>
      {/* Persistent floating Copilot launcher when not on the main AI Command Center tab */}
      {dashboardTab !== "ai_copilot" && !copilotDrawerOpen && (
        <button
          onClick={() => setCopilotDrawerOpen(true)}
          className="fixed bottom-20 md:bottom-6 right-5 z-30 flex items-center gap-2 rounded-full bg-brand text-brand-foreground px-4 py-2.5 shadow-lg hover:bg-brand/90 transition-all active:scale-95"
          aria-label="Open Central AI Copilot"
        >
          <Sparkles className="w-4 h-4" />
          <span className="text-xs font-semibold">Central Copilot</span>
          <kbd className="hidden sm:inline-flex items-center gap-0.5 rounded bg-brand-foreground/15 px-1.5 py-0.5 text-[10px] font-mono">
            ⌘K
          </kbd>
        </button>
      )}

      <Sheet open={copilotDrawerOpen} onOpenChange={setCopilotDrawerOpen}>
        <SheetContent side="right" className="w-full sm:max-w-lg p-0 flex flex-col">
          <SheetHeader className="p-4 border-b bg-muted/20 shrink-0">
            <div className="flex items-center justify-between gap-2 pr-6">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-brand/10 text-brand flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <SheetTitle className="text-sm font-semibold truncate">
                    Central AI Copilot
                  </SheetTitle>
                  <SheetDescription className="text-[11px] truncate">
                    Context: {workspaceContext.module} · {workspaceContext.vertical}
                  </SheetDescription>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={startNewSession}
                  title="New Copilot conversation"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" /> New
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setCopilotDrawerOpen(false)
                    setDashboardTab("ai_copilot")
                  }}
                  title="Open full AI Command Center"
                >
                  Full View <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
                </Button>
              </div>
            </div>
          </SheetHeader>

          {/* Pending approvals banner */}
          {pendingApprovals.length > 0 && (
            <div className="border-b bg-amber-50/70 dark:bg-amber-950/20 p-3 space-y-2 max-h-48 overflow-y-auto shrink-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                <ShieldAlert className="w-3.5 h-3.5" />
                {pendingApprovals.length} pending approval{pendingApprovals.length === 1 ? "" : "s"}
              </div>
              {pendingApprovals.map((a) => (
                <div key={a.id} className="rounded border bg-background p-2 text-xs space-y-1.5">
                  <div className="font-medium truncate">
                    {a.proposal?.command || "Action confirmation required"}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      className="h-6 px-2 text-[11px] bg-brand text-brand-foreground"
                      disabled={approvalBusy === a.id}
                      onClick={() => handleApproval(a.id, "approve")}
                    >
                      {approvalBusy === a.id ? (
                        <Loader2 className="w-3 h-3 animate-spin mr-1" />
                      ) : (
                        <Check className="w-3 h-3 mr-1" />
                      )}
                      Approve & Run
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      disabled={approvalBusy === a.id}
                      onClick={() => handleApproval(a.id, "reject")}
                    >
                      <X className="w-3 h-3 mr-1" /> Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <div className="py-6 space-y-4">
                <div className="text-center space-y-1">
                  <MessageSquare className="w-8 h-8 mx-auto text-brand/70" />
                  <p className="text-sm font-medium">Ask across your entire business</p>
                  <p className="text-xs text-muted-foreground">
                    Aware of your active workspace ({workspaceContext.module}) and authorized modules.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                    Contextual Suggestions
                  </div>
                  {quickPrompts.map((p) => (
                    <button
                      key={p}
                      onClick={() => sendCommand(p)}
                      className="w-full text-left text-xs p-2.5 rounded-md border hover:bg-accent hover:border-brand/50 transition-colors"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => {
                const isUser = m.role === "user"
                const showTrace = !!expandedReasoning[m.id]
                return (
                  <div key={m.id} className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
                    <div
                      className={cn(
                        "rounded-lg px-3 py-2 text-xs max-w-[90%] whitespace-pre-wrap break-words",
                        isUser ? "bg-brand text-brand-foreground" : "bg-muted"
                      )}
                    >
                      {m.content}
                    </div>
                    {!isUser && m.reasoningTrace && (
                      <button
                        onClick={() =>
                          setExpandedReasoning((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                        }
                        className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        {showTrace ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                        Plan & Verify Trace
                      </button>
                    )}
                    {!isUser && showTrace && m.reasoningTrace && (
                      <pre className="text-[11px] bg-muted/50 rounded p-2 max-w-[90%] max-h-36 overflow-y-auto whitespace-pre-wrap text-muted-foreground">
                        {m.reasoningTrace}
                      </pre>
                    )}
                    {!isUser && m.followUpSuggestions && m.followUpSuggestions.length > 0 && (
                      <div className="flex flex-wrap gap-1 max-w-[90%]">
                        {m.followUpSuggestions.slice(0, 3).map((s) => (
                          <button
                            key={s}
                            onClick={() => sendCommand(s)}
                            className="text-[11px] px-2 py-0.5 border rounded-full hover:bg-accent"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })
            )}
            {loading && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Planning & executing…
              </div>
            )}
          </div>

          {/* Input composer */}
          <div className="border-t p-3 space-y-2 bg-background shrink-0">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <Badge variant="outline" className="text-[10px] font-normal">
                {workspaceContext.module}
              </Badge>
              <span className="flex items-center gap-1">
                <Command className="w-3 h-3" />K to toggle
              </span>
            </div>
            <div className="flex gap-2 items-end">
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    sendCommand()
                  }
                }}
                placeholder="Ask Copilot anything or give an instruction..."
                rows={2}
                className="resize-none text-xs"
                disabled={loading}
                maxLength={2000}
              />
              <Button
                size="sm"
                onClick={() => sendCommand()}
                disabled={loading || !input.trim()}
                className="bg-brand hover:bg-brand/90 text-brand-foreground shrink-0 h-9"
              >
                <Send className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
