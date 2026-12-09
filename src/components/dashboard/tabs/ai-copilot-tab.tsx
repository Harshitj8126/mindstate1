"use client"

import { useEffect, useState, useRef, useCallback } from "react"
import {
  Sparkles, Send, Settings as SettingsIcon, Plus, History, Trash2,
  ChevronDown, ChevronRight, ThumbsUp, ThumbsDown, Bot, X,
  Mic, Loader2, MessageSquare, Paperclip, Image as ImageIcon,
  Eye,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ──────────────────────────────────────────────────────────────────

interface SessionSummary {
  id: string
  title: string | null
  isActive: boolean
  lastMessageAt: string
  createdAt: string
  messageCount: number
}

interface Message {
  id: string
  role: "user" | "assistant" | "system"
  content: string
  intent: string | null
  plan: any
  actionsTaken: any
  reasoningTrace: string | null
  feedback: string | null
  followUpSuggestions: string[]
  createdAt: string
}

interface Directive {
  id: string
  directive: string
  category: string
  isHardLimit: boolean
  isActive: boolean
  createdBy: string
  createdAt: string
}

interface PersonaOverride {
  id: string
  overrideText: string
  category: string
  isActive: boolean
  createdBy: string
  createdAt: string
}

interface ProcessResult {
  response: string
  intent: string
  plan: any[]
  actionsTaken: any[]
  reasoningTrace?: string
  sessionId: string
  messageId: string
  followUpSuggestions: string[]
}

// ─── Main component ─────────────────────────────────────────────────────────

export function AICopilotTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [directives, setDirectives] = useState<Directive[]>([])
  const [personaOverrides, setPersonaOverrides] = useState<PersonaOverride[]>([])
  const [aiEmployeeActivity, setAiEmployeeActivity] = useState<any[]>([])
  const [attachedImage, setAttachedImage] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Feature 2: Pending proactive actions
  const [pendingActions, setPendingActions] = useState<any[]>([])
  const [actionProcessing, setActionProcessing] = useState<string | null>(null)
  // Phase E4 — Copilot pending approvals (the S4 confirmation workflow)
  const [copilotApprovals, setCopilotApprovals] = useState<any[]>([])
  const [approvalProcessing, setApprovalProcessing] = useState<string | null>(null)
  // Phase E4 — Trace panel toggle (shows the live Plan→Act→Verify trace)
  const [showTrace, setShowTrace] = useState(false)

  // ─── Phase E4: Load pending Copilot approvals ─────────────────────────────
  const loadCopilotApprovals = useCallback(async () => {
    try {
      const data = await api.get<{ approvals: any[] }>("/api/v1/copilot/approvals?status=pending")
      setCopilotApprovals(data.approvals || [])
    } catch {
      // Endpoint might not be available yet — silently ignore
    }
  }, [])
  useEffect(() => { loadCopilotApprovals() }, [loadCopilotApprovals])

  // ─── Phase E4: Approve a pending Copilot plan ───────────────────────────
  const approveCopilotPlan = async (approvalId: string) => {
    setApprovalProcessing(approvalId)
    try {
      await api.post(`/api/v1/copilot/approvals/${approvalId}/approve`)
      toast.success("Plan approved — Copilot will continue executing")
      loadCopilotApprovals()
    } catch (err: any) {
      toast.error(err.message || "Failed to approve plan")
    } finally {
      setApprovalProcessing(null)
    }
  }

  // ─── Phase E4: Reject a pending Copilot plan ─────────────────────────────
  const rejectCopilotPlan = async (approvalId: string) => {
    setApprovalProcessing(approvalId)
    try {
      await api.post(`/api/v1/copilot/approvals/${approvalId}/reject`, { reason: "Rejected by owner" })
      toast.success("Plan rejected")
      loadCopilotApprovals()
    } catch (err: any) {
      toast.error(err.message || "Failed to reject plan")
    } finally {
      setApprovalProcessing(null)
    }
  }

  // ─── Phase E7 gap-fix #15: Edit a pending Copilot plan ──────────────────
  // "Edit" rejects the current plan + sends the original command back to the
  // input box so the user can modify + resubmit. The user effectively re-plans.
  const editCopilotPlan = async (approvalId: string, originalCommand: string) => {
    setApprovalProcessing(approvalId)
    try {
      await api.post(`/api/v1/copilot/approvals/${approvalId}/reject`, { reason: "Editing plan" })
      // Put the original command back in the input box so the user can edit it
      if (originalCommand) {
        setInput(originalCommand)
        toast("Plan rejected — edit your command and resend.", { description: "Original command restored to input box" })
      } else {
        toast.success("Plan rejected — type a new command to re-plan")
      }
      loadCopilotApprovals()
    } catch (err: any) {
      toast.error(err.message || "Failed to edit plan")
    } finally {
      setApprovalProcessing(null)
    }
  }

  // ─── Load suggestions on mount ───────────────────────────────────────────────
  const loadSuggestions = useCallback(async () => {
    try {
      const data = await api.get<{ suggestions: string[] }>("/api/v1/ai-copilot/suggestions")
      setSuggestions(data.suggestions || [])
    } catch {}
  }, [])
  useEffect(() => { loadSuggestions() }, [loadSuggestions])

  // ─── Feature 2: Load pending proactive actions ────────────────────────────
  const loadPendingActions = useCallback(async () => {
    try {
      const data = await api.get<{ pendingActions: any[] }>("/api/v1/ai-employee/proactive")
      setPendingActions(data.pendingActions || [])
    } catch {}
  }, [])
  useEffect(() => { loadPendingActions() }, [loadPendingActions])

  // ─── Feature 2: Approve a proactive action ────────────────────────────────
  const approveAction = async (actionId: string) => {
    setActionProcessing(actionId)
    try {
      await api.post(`/api/v1/ai-employee/proactive/${actionId}/approve`)
      toast.success("Action approved + executed")
      loadPendingActions()
    } catch (err: any) { toast.error(err.message || "Approval failed") }
    finally { setActionProcessing(null) }
  }

  // ─── Feature 2: Reject a proactive action ────────────────────────────────
  const rejectAction = async (actionId: string) => {
    setActionProcessing(actionId)
    try {
      await api.post(`/api/v1/ai-employee/proactive/${actionId}/reject`, { reason: "Rejected by owner" })
      toast.success("Action rejected")
      loadPendingActions()
    } catch (err: any) { toast.error(err.message || "Rejection failed") }
    finally { setActionProcessing(null) }
  }

  // ─── Load session list on mount ──────────────────────────────────────────────
  const loadSessions = useCallback(async () => {
    try {
      const data = await api.get<{ sessions: SessionSummary[] }>("/api/v1/ai-copilot/sessions?limit=10")
      setSessions(data.sessions || [])
    } catch {}
  }, [])
  useEffect(() => { loadSessions() }, [loadSessions])

  // ─── Auto-scroll to bottom when messages change ────────────────────────────
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, loading])

  // ─── Send command ────────────────────────────────────────────────────────────
  const send = async (overrideInput?: string) => {
    const text = (overrideInput ?? input).trim()
    if ((!text && !attachedImage) || loading) return

    // If image is attached, use the multimodal endpoint
    if (attachedImage) {
      const formData = new FormData()
      formData.append("image", attachedImage)
      formData.append("command", text || "What's in this image?")
      if (sessionId) formData.append("sessionId", sessionId)

      // Optimistic UI
      const userMsg: Message = {
        id: `temp-${Date.now()}`, role: "user", content: text || "📎 [Image uploaded]",
        intent: null, plan: null, actionsTaken: null, reasoningTrace: null, feedback: null,
        followUpSuggestions: [], createdAt: new Date().toISOString(),
      }
      setMessages((prev) => [...prev, userMsg])
      setInput("")
      setAttachedImage(null)
      setImagePreview(null)
      setLoading(true)
      try {
        const res = await fetch("/api/v1/ai-copilot/multimodal", {
          method: "POST",
          headers: { "Authorization": `Bearer ${localStorage.getItem("ms_token") || ""}` },
          body: formData,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json() as ProcessResult
        if (data.sessionId) setSessionId(data.sessionId)
        setMessages((prev) => [...prev, {
          id: data.messageId, role: "assistant", content: data.response,
          intent: data.intent, plan: data.plan, actionsTaken: data.actionsTaken,
          reasoningTrace: data.reasoningTrace ?? null, feedback: null,
          followUpSuggestions: data.followUpSuggestions || [], createdAt: new Date().toISOString(),
        }])
        loadSessions()
      } catch (err: any) {
        toast.error(err.message || "Image analysis failed")
      } finally { setLoading(false) }
      return
    }

    if (!text) return
    // Optimistic UI: add user message immediately
    const userMsg: Message = {
      id: `temp-${Date.now()}`,
      role: "user",
      content: text,
      intent: null,
      plan: null,
      actionsTaken: null,
      reasoningTrace: null,
      feedback: null,
      followUpSuggestions: [],
      createdAt: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, userMsg])
    setInput("")
    setLoading(true)
    try {
      const res = await api.post<ProcessResult>("/api/v1/ai-copilot", {
        command: text,
        sessionId: sessionId ?? undefined,
        modality: "text",
        workspaceContext: {
          workspace: "ai_command_center",
          vertical: me?.tenant?.businessType || "retail",
          module: "ai_copilot",
        },
      })
      if (res.sessionId) setSessionId(res.sessionId)
      const assistantMsg: Message = {
        id: res.messageId,
        role: "assistant",
        content: res.response,
        intent: res.intent,
        plan: res.plan,
        actionsTaken: res.actionsTaken,
        reasoningTrace: res.reasoningTrace ?? null,
        feedback: null,
        followUpSuggestions: res.followUpSuggestions || [],
        createdAt: new Date().toISOString(),
      }
      setMessages((prev) => [...prev, assistantMsg])
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "AI Copilot failed")
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: "I'm sorry, I ran into an error. Please try again. 🙏",
          intent: null,
          plan: null,
          actionsTaken: null,
          reasoningTrace: null,
          feedback: null,
          followUpSuggestions: [],
          createdAt: new Date().toISOString(),
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  // ─── Start new session ──────────────────────────────────────────────────────
  const startNewSession = () => {
    setSessionId(null)
    setMessages([])
    setShowHistory(false)
  }

  // ─── Load existing session ──────────────────────────────────────────────────
  const loadSession = async (sid: string) => {
    try {
      const data = await api.get<{ session: any; messages: Message[] }>(`/api/v1/ai-copilot/sessions/${sid}?limit=100`)
      setMessages(data.messages || [])
      setSessionId(sid)
      setShowHistory(false)
    } catch { toast.error("Failed to load session") }
  }

  // ─── Delete session ─────────────────────────────────────────────────────────
  const deleteSession = async (sid: string) => {
    try {
      await api.delete(`/api/v1/ai-copilot/sessions/${sid}`)
      toast.success("Session deleted")
      if (sessionId === sid) startNewSession()
      loadSessions()
    } catch { toast.error("Failed to delete session") }
  }

  // ─── Feedback (thumbs up/down) ──────────────────────────────────────────────
  const recordFeedback = async (messageId: string, feedback: "up" | "down") => {
    if (messageId.startsWith("temp-") || messageId.startsWith("err-")) return
    try {
      await api.post("/api/v1/ai-copilot/feedback", { messageId, feedback })
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, feedback } : m)))
      if (feedback === "down") {
        toast("Thanks for the feedback — I'll improve. Please tell me what I got wrong in your next message.", { description: "Your correction helps me learn" })
      }
    } catch { toast.error("Failed to record feedback") }
  }

  // ─── Open settings ────────────────────────────────────────────────────────
  const openSettings = async () => {
    setSettingsOpen(true)
    try {
      const [d, p] = await Promise.all([
        api.get<{ directives: Directive[] }>("/api/v1/ai-copilot/directives?includeInactive=true"),
        api.get<{ overrides: PersonaOverride[] }>("/api/v1/ai-copilot/persona?includeInactive=true"),
      ])
      setDirectives(d.directives || [])
      setPersonaOverrides(p.overrides || [])
    } catch { toast.error("Failed to load settings") }
  }

  // ─── Toggle directive ──────────────────────────────────────────────────────
  const toggleDirective = async (id: string, isActive: boolean) => {
    try {
      await api.patch(`/api/v1/ai-copilot/directives/${id}`, { isActive })
      setDirectives((prev) => prev.map((d) => (d.id === id ? { ...d, isActive } : d)))
    } catch { toast.error("Failed to toggle directive") }
  }

  // ─── Toggle persona override ───────────────────────────────────────────────
  const togglePersona = async (id: string, isActive: boolean) => {
    try {
      await api.patch(`/api/v1/ai-copilot/persona?id=${id}`, { isActive })
      setPersonaOverrides((prev) => prev.map((p) => (p.id === id ? { ...p, isActive } : p)))
    } catch { toast.error("Failed to toggle persona override") }
  }

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center justify-between">
            <span className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-brand" /> AI Copilot
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={startNewSession}>
                <Plus className="w-3.5 h-3.5 mr-1" /> New
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowHistory(!showHistory)}>
                <History className="w-3.5 h-3.5 mr-1" /> History
              </Button>
              <Button variant="outline" size="sm" onClick={() => setShowTrace(!showTrace)} aria-pressed={showTrace}>
                <Eye className="w-3.5 h-3.5 mr-1" /> Trace
              </Button>
              <Button variant="outline" size="sm" onClick={openSettings}>
                <SettingsIcon className="w-3.5 h-3.5 mr-1" /> Settings
              </Button>
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {/* ─── Phase E4: Copilot Trace Panel (collapsible) ─────────────────── */}
          {showTrace && (
            <div className="mb-4 p-3 border rounded-lg bg-slate-50 dark:bg-slate-900/20">
              <div className="flex items-center gap-2 mb-2">
                <Eye className="w-4 h-4 text-slate-600" />
                <span className="text-sm font-semibold">Copilot Trace (Plan → Act → Verify)</span>
              </div>
              <p className="text-xs text-muted-foreground">
                The Copilot's reasoning is shown per-message below. Click the "Reasoning" or
                "Actions taken" sections on any assistant message to see the trace for that turn.
              </p>
              <div className="mt-2 text-xs text-muted-foreground space-y-1">
                <div>• <span className="font-medium">Plan:</span> The ordered list of tool calls the planner proposed</div>
                <div>• <span className="font-medium">Actions taken:</span> The tools actually executed + their results</div>
                <div>• <span className="font-medium">Reasoning:</span> The LLM's thinking trace (when available)</div>
              </div>
            </div>
          )}

          {/* ─── Phase E4: Copilot Approval Card (S4 confirmation workflow) ─── */}
          {copilotApprovals.length > 0 && !showHistory && (
            <div className="mb-4 p-3 border rounded-lg bg-blue-50 dark:bg-blue-950/20">
              <div className="flex items-center gap-2 mb-2">
                <Sparkles className="w-4 h-4 text-blue-600" />
                <span className="text-sm font-semibold">{copilotApprovals.length} Copilot Plan{copilotApprovals.length > 1 ? "s" : ""} Awaiting Approval</span>
              </div>
              <div className="space-y-2">
                {copilotApprovals.slice(0, 3).map((approval) => (
                  <div key={approval.id} className="flex items-start justify-between gap-2 p-2 border rounded bg-background">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">
                        {approval.proposal?.command || "Plan awaiting approval"}
                      </p>
                      {approval.proposal?.plan && Array.isArray(approval.proposal.plan) && (
                        <ol className="text-xs text-muted-foreground mt-1 list-decimal list-inside">
                          {approval.proposal.plan.slice(0, 4).map((step: any, i: number) => (
                            <li key={i} className="truncate">
                              <span className="font-mono">{step.toolSlug}</span>
                              <span className="text-muted-foreground/70"> ({JSON.stringify(step.args || {}).slice(0, 60)})</span>
                            </li>
                          ))}
                          {approval.proposal.plan.length > 4 && (
                            <li className="text-muted-foreground/70">+ {approval.proposal.plan.length - 4} more step(s)</li>
                          )}
                        </ol>
                      )}
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button
                        size="sm"
                        className="h-7 text-xs bg-green-600 hover:bg-green-700 text-white"
                        onClick={() => approveCopilotPlan(approval.id)}
                        disabled={approvalProcessing === approval.id}
                      >
                        {approvalProcessing === approval.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Approve"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => editCopilotPlan(approval.id, approval.proposal?.command || "")}
                        disabled={approvalProcessing === approval.id}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => rejectCopilotPlan(approval.id)}
                        disabled={approvalProcessing === approval.id}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ))}
                {copilotApprovals.length > 3 && (
                  <p className="text-xs text-muted-foreground text-center">
                    + {copilotApprovals.length - 3} more plan{copilotApprovals.length - 3 > 1 ? "s" : ""} awaiting approval
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ─── Feature 2: Pending Proactive Actions Panel ───────────────────── */}
          {pendingActions.length > 0 && !showHistory && (
            <div className="mb-4 p-3 border rounded-lg bg-amber-50 dark:bg-amber-950/20">
              <div className="flex items-center gap-2 mb-2">
                <Sparkles className="w-4 h-4 text-amber-600" />
                <span className="text-sm font-semibold">{pendingActions.length} Pending AI Action{pendingActions.length > 1 ? "s" : ""}</span>
              </div>
              <div className="space-y-2">
                {pendingActions.slice(0, 3).map((action) => (
                  <div key={action.id} className="flex items-start justify-between gap-2 p-2 border rounded bg-background">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium truncate">{action.description}</p>
                      {action.estimatedCostPaise > 0 && (
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Cost: ₹{(action.estimatedCostPaise / 100).toFixed(0)} · Reach: ~{action.estimatedReach} consumers
                        </p>
                      )}
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <Button
                        size="sm"
                        className="h-7 text-xs bg-green-600 hover:bg-green-700 text-white"
                        onClick={() => approveAction(action.id)}
                        disabled={actionProcessing === action.id}
                      >
                        {actionProcessing === action.id ? <Loader2 className="w-3 h-3 animate-spin" /> : "Approve"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => rejectAction(action.id)}
                        disabled={actionProcessing === action.id}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ))}
                {pendingActions.length > 3 && (
                  <p className="text-xs text-muted-foreground text-center">+ {pendingActions.length - 3} more pending action{pendingActions.length - 3 > 1 ? "s" : ""}</p>
                )}
              </div>
            </div>
          )}

          {showHistory ? (
            <SessionHistory sessions={sessions} onLoad={loadSession} onDelete={deleteSession} onClose={() => setShowHistory(false)} />
          ) : (
            <ChatArea
              messages={messages}
              loading={loading}
              input={input}
              setInput={setInput}
              onSend={() => send()}
              suggestions={suggestions}
              onSuggestionClick={(s) => send(s)}
              scrollRef={scrollRef}
              onFeedback={recordFeedback}
              sessionId={sessionId}
              attachedImage={attachedImage}
              setAttachedImage={setAttachedImage}
              imagePreview={imagePreview}
              setImagePreview={setImagePreview}
              fileInputRef={fileInputRef}
            />
          )}
        </CardContent>
      </Card>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        directives={directives}
        personaOverrides={personaOverrides}
        onToggleDirective={toggleDirective}
        onTogglePersona={togglePersona}
        onDirectiveCreated={() => openSettings()}
        onPersonaCreated={() => openSettings()}
        me={me}
      />
    </div>
  )
}

// ─── Chat Area ──────────────────────────────────────────────────────────────

function ChatArea({
  messages, loading, input, setInput, onSend, suggestions, onSuggestionClick, scrollRef, onFeedback, sessionId,
  attachedImage, setAttachedImage, imagePreview, setImagePreview, fileInputRef,
}: {
  messages: Message[]
  loading: boolean
  input: string
  setInput: (s: string) => void
  onSend: () => void
  suggestions: string[]
  onSuggestionClick: (s: string) => void
  scrollRef: React.RefObject<HTMLDivElement | null>
  onFeedback: (id: string, feedback: "up" | "down") => void
  sessionId: string | null
  attachedImage: File | null
  setAttachedImage: (f: File | null) => void
  imagePreview: string | null
  setImagePreview: (s: string | null) => void
  fileInputRef: React.RefObject<HTMLInputElement | null>
}) {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      onSend()
    }
  }
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith("image/")) { toast.error("Please select an image file"); return }
    if (file.size > 10 * 1024 * 1024) { toast.error("Image too large (max 10 MB)"); return }
    setAttachedImage(file)
    setImagePreview(URL.createObjectURL(file))
  }
  const handleRemoveImage = () => {
    setAttachedImage(null)
    setImagePreview(null)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  return (
    <div className="flex flex-col h-[calc(100vh-280px)] min-h-[400px]">
      {/* Hidden file input for image upload */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileSelect}
        className="hidden"
      />
      {/* Messages stream */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-4 pr-1">
        {messages.length === 0 && !loading && (
          <EmptyState suggestions={suggestions} onSuggestionClick={onSuggestionClick} />
        )}
        {messages.map((m) => (
          <MessageBubble key={m.id} message={m} onFeedback={onFeedback} onSuggestionClick={onSuggestionClick} />
        ))}
        {loading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="w-3 h-3 animate-spin" /> Reasoning…
          </div>
        )}
      </div>

      {/* Image preview (shown when image is attached) */}
      {imagePreview && attachedImage && (
        <div className="border-t pt-2 mt-2 flex items-center gap-2">
          <div className="relative">
            <img src={imagePreview} alt="Attached" className="w-16 h-16 object-cover rounded border" />
            <button
              onClick={handleRemoveImage}
              className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white rounded-full flex items-center justify-center text-xs"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          <span className="text-xs text-muted-foreground">{attachedImage.name} ({(attachedImage.size / 1024).toFixed(0)} KB)</span>
        </div>
      )}

      {/* Input bar */}
      <div className="border-t pt-3 mt-3 space-y-2">
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a command… (e.g. 'today's sales', 'top 3 customers', 'low stock items')"
          className="resize-none"
          rows={2}
          disabled={loading}
          maxLength={2000}
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{input.length}/2000</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={loading}
              title="Attach image"
            >
              <Paperclip className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => toast.info("Voice input coming soon — Phase D")}
              disabled
              title="Voice input (Phase D)"
            >
              <Mic className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" onClick={onSend} disabled={loading || (!input.trim() && !attachedImage)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              <Send className="w-3.5 h-3.5 mr-1" /> Send
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Empty State (with suggested command chips) ───────────────────────────────

function EmptyState({ suggestions, onSuggestionClick }: { suggestions: string[]; onSuggestionClick: (s: string) => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <div className="w-12 h-12 rounded-full bg-brand/10 flex items-center justify-center mb-3">
        <Sparkles className="w-6 h-6 text-brand" />
      </div>
      <h3 className="text-lg font-semibold mb-1">AI Copilot</h3>
      <p className="text-sm text-muted-foreground mb-6 max-w-md">
        I'm your business assistant. Ask me anything — sales, customers, inventory, marketing, AI Employees, tickets, reports. I'll execute across all your dashboard tabs.
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-w-2xl">
        {suggestions.slice(0, 8).map((s) => (
          <button
            key={s}
            onClick={() => onSuggestionClick(s)}
            className="text-left px-3 py-2 text-sm border rounded-md hover:bg-accent hover:border-brand/50 transition-colors"
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  )
}

// ─── Message Bubble ──────────────────────────────────────────────────────────

function MessageBubble({
  message,
  onFeedback,
  onSuggestionClick,
}: {
  message: Message
  onFeedback: (id: string, feedback: "up" | "down") => void
  onSuggestionClick?: (s: string) => void
}) {
  const [showReasoning, setShowReasoning] = useState(false)
  const [showActions, setShowActions] = useState(false)

  const isUser = message.role === "user"
  return (
    <div className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
      <div
        className={cn(
          "rounded-lg px-4 py-2 max-w-[85%] whitespace-pre-wrap break-words",
          isUser ? "bg-brand text-brand-foreground" : "bg-muted"
        )}
      >
        {message.content}
      </div>

      {/* Assistant extras: reasoning, actions, feedback, follow-ups */}
      {!isUser && (
        <div className="flex flex-col gap-1.5 max-w-[85%] w-full">
          {/* Collapsible: Reasoning */}
          {message.reasoningTrace && (
            <button
              onClick={() => setShowReasoning(!showReasoning)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {showReasoning ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              Reasoning
            </button>
          )}
          {showReasoning && message.reasoningTrace && (
            <pre className="text-xs text-muted-foreground bg-muted/50 rounded p-2 max-h-40 overflow-y-auto whitespace-pre-wrap">
              {message.reasoningTrace}
            </pre>
          )}

          {/* Collapsible: Actions taken */}
          {message.actionsTaken && Array.isArray(message.actionsTaken) && message.actionsTaken.length > 0 && (
            <button
              onClick={() => setShowActions(!showActions)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {showActions ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              {message.actionsTaken.length} action{message.actionsTaken.length === 1 ? "" : "s"} taken
            </button>
          )}
          {showActions && message.actionsTaken && Array.isArray(message.actionsTaken) && (
            <div className="text-xs bg-muted/50 rounded p-2 space-y-1">
              {message.actionsTaken.map((a: any, i: number) => (
                <div key={i} className="flex gap-2">
                  <Badge variant="outline" className="text-xs">{a.system}</Badge>
                  <span className="font-mono">{a.action}</span>
                  {a.durationMs && <span className="text-muted-foreground">({a.durationMs}ms)</span>}
                  {a.result?.error && <span className="text-red-600">❌ {a.result.error}</span>}
                </div>
              ))}
            </div>
          )}

          {/* Feedback + follow-ups */}
          <div className="flex items-center gap-2 flex-wrap">
            {!message.id.startsWith("temp-") && !message.id.startsWith("err-") && (
              <>
                <button
                  onClick={() => onFeedback(message.id, "up")}
                  className={cn("p-1 rounded hover:bg-accent", message.feedback === "up" && "text-green-600")}
                  title="Good response"
                >
                  <ThumbsUp className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => onFeedback(message.id, "down")}
                  className={cn("p-1 rounded hover:bg-accent", message.feedback === "down" && "text-red-600")}
                  title="Poor response — please tell me what went wrong"
                >
                  <ThumbsDown className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            {message.followUpSuggestions && message.followUpSuggestions.length > 0 && (
              <div className="flex gap-1 flex-wrap">
                {message.followUpSuggestions.slice(0, 3).map((s) => (
                  <button
                    key={s}
                    className="text-xs px-2 py-0.5 border rounded-full hover:bg-accent"
                    onClick={() => onSuggestionClick?.(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Session History ─────────────────────────────────────────────────────────

function SessionHistory({
  sessions, onLoad, onDelete, onClose,
}: {
  sessions: SessionSummary[]
  onLoad: (id: string) => void
  onDelete: (id: string) => void
  onClose: () => void
}) {
  if (sessions.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <MessageSquare className="w-8 h-8 mx-auto mb-2 opacity-50" />
        <p className="text-sm">No past sessions yet</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={onClose}>Start a new chat</Button>
      </div>
    )
  }
  return (
    <div className="space-y-2 max-h-[60vh] overflow-y-auto">
      {sessions.map((s) => (
        <div
          key={s.id}
          className="flex items-center justify-between p-3 border rounded-md hover:bg-accent cursor-pointer"
          onClick={() => onLoad(s.id)}
        >
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{s.title || "Untitled session"}</p>
            <p className="text-xs text-muted-foreground">
              {new Date(s.lastMessageAt).toLocaleString()} · {s.messageCount} message{s.messageCount === 1 ? "" : "s"}
            </p>
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(s.id) }}
            className="p-1.5 text-muted-foreground hover:text-red-600"
            title="Delete session"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <Button variant="outline" size="sm" className="w-full mt-2" onClick={onClose}>
        Start new chat
      </Button>
    </div>
  )
}

// ─── Settings Dialog (Directives + Persona) ──────────────────────────────────

function SettingsDialog({
  open, onOpenChange, directives, personaOverrides, onToggleDirective, onTogglePersona, onDirectiveCreated, onPersonaCreated, me,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  directives: Directive[]
  personaOverrides: PersonaOverride[]
  onToggleDirective: (id: string, isActive: boolean) => void
  onTogglePersona: (id: string, isActive: boolean) => void
  onDirectiveCreated: () => void
  onPersonaCreated: () => void
  me: MeResponse
}) {
  const [newDirective, setNewDirective] = useState("")
  const [newDirectiveCategory, setNewDirectiveCategory] = useState("time_restriction")
  const [newDirectiveHard, setNewDirectiveHard] = useState(false)
  const [newPersona, setNewPersona] = useState("")
  const [newPersonaCategory, setNewPersonaCategory] = useState("tone")
  const [creating, setCreating] = useState(false)
  const [memories, setMemories] = useState<Array<{ id: string; skillSlug: string; facts: Record<string, any>; meta?: { layer?: string; module?: string; verified?: boolean } }>>([])
  const [budget, setBudget] = useState<{ monthlyTokenCap: number; tokensUsedThisMonth: number } | null>(null)
  const [learningPairsCount, setLearningPairsCount] = useState(0)

  const loadMemoryAndBudget = useCallback(async () => {
    try {
      const [memRes, budgetRes] = await Promise.all([
        api.get<{ memories: any[]; learningPairsCount?: number }>("/api/v1/ai-copilot/memory"),
        api.get<{ budget: { monthlyTokenCap: number; tokensUsedThisMonth: number } }>("/api/v1/ai-copilot/budget"),
      ])
      setMemories(memRes.memories || [])
      setLearningPairsCount(memRes.learningPairsCount || 0)
      if (budgetRes.budget) setBudget(budgetRes.budget)
    } catch {
      // non-fatal
    }
  }, [])

  useEffect(() => {
    if (open) loadMemoryAndBudget()
  }, [open, loadMemoryAndBudget])

  const deleteMemoryEntry = async (skillSlug: string) => {
    try {
      await api.delete(`/api/v1/ai-copilot/memory?skillSlug=${encodeURIComponent(skillSlug)}`)
      toast.success(`Removed memory for ${skillSlug}`)
      loadMemoryAndBudget()
    } catch {
      toast.error("Failed to remove memory")
    }
  }

  const createDirective = async () => {
    if (!newDirective.trim()) return
    setCreating(true)
    try {
      await api.post("/api/v1/ai-copilot/directives", {
        directive: newDirective,
        category: newDirectiveCategory,
        isHardLimit: newDirectiveHard,
      })
      toast.success("Directive added")
      setNewDirective("")
      setNewDirectiveHard(false)
      onDirectiveCreated()
    } catch { toast.error("Failed to add directive") }
    finally { setCreating(false) }
  }

  const createPersona = async () => {
    if (!newPersona.trim()) return
    setCreating(true)
    try {
      await api.post("/api/v1/ai-copilot/persona", {
        overrideText: newPersona,
        category: newPersonaCategory,
      })
      toast.success("Persona override added")
      setNewPersona("")
      onPersonaCreated()
    } catch { toast.error("Failed to add persona override") }
    finally { setCreating(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>AI Copilot Settings</DialogTitle>
          <DialogDescription>
            Directives are rules I'll always follow. Persona overrides change how I respond. You can add new ones in natural language.
          </DialogDescription>
        </DialogHeader>

        {/* Directives section */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <span>Directives</span>
            <Badge variant="secondary">{directives.length}</Badge>
          </h3>

          {/* Add new directive */}
          <div className="space-y-2 border rounded-md p-3 bg-muted/30">
            <Label className="text-xs">Add new directive</Label>
            <Input
              value={newDirective}
              onChange={(e) => setNewDirective(e.target.value)}
              placeholder="e.g. 'Never send WhatsApp after 9 PM' or 'Always greet repeat customers by name'"
            />
            <div className="flex gap-2 items-center">
              <Select value={newDirectiveCategory} onValueChange={setNewDirectiveCategory}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="time_restriction">Time restriction</SelectItem>
                  <SelectItem value="customer_handling">Customer handling</SelectItem>
                  <SelectItem value="upsell">Upsell</SelectItem>
                  <SelectItem value="frequency_cap">Frequency cap</SelectItem>
                  <SelectItem value="scope_limit">Scope limit</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1.5 text-xs">
                <Switch checked={newDirectiveHard} onCheckedChange={setNewDirectiveHard} />
                Hard limit (I'll refuse to violate)
              </label>
              <Button size="sm" onClick={createDirective} disabled={creating || !newDirective.trim()} className="ml-auto">
                Add
              </Button>
            </div>
          </div>

          {/* List existing directives */}
          {directives.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-4">No directives yet</p>
          ) : (
            <div className="space-y-2">
              {directives.map((d) => (
                <div key={d.id} className="flex items-center gap-2 p-2 border rounded-md">
                  <Switch checked={d.isActive} onCheckedChange={(v) => onToggleDirective(d.id, v)} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm truncate">{d.directive}</p>
                    <div className="flex gap-1.5 mt-0.5">
                      <Badge variant="outline" className="text-xs">{d.category}</Badge>
                      {d.isHardLimit && <Badge variant="destructive" className="text-xs">HARD</Badge>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Persona overrides section */}
        <div className="space-y-3 pt-4 border-t">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <span>Persona Overrides</span>
            <Badge variant="secondary">{personaOverrides.length}</Badge>
          </h3>

          <div className="space-y-2 border rounded-md p-3 bg-muted/30">
            <Label className="text-xs">Add new persona override</Label>
            <Input
              value={newPersona}
              onChange={(e) => setNewPersona(e.target.value)}
              placeholder="e.g. 'Be more casual' or 'Use Hinglish when the customer uses Hinglish'"
            />
            <div className="flex gap-2 items-center">
              <Select value={newPersonaCategory} onValueChange={setNewPersonaCategory}>
                <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="tone">Tone</SelectItem>
                  <SelectItem value="language">Language</SelectItem>
                  <SelectItem value="formality">Formality</SelectItem>
                  <SelectItem value="formatting">Formatting</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
              <Button size="sm" onClick={createPersona} disabled={creating || !newPersona.trim()} className="ml-auto">
                Add
              </Button>
            </div>
          </div>

          {personaOverrides.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-4">No persona overrides yet</p>
          ) : (
            <div className="space-y-2">
              {personaOverrides.map((p) => (
                <div key={p.id} className="flex items-center gap-2 p-2 border rounded-md">
                  <Switch checked={p.isActive} onCheckedChange={(v) => onTogglePersona(p.id, v)} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm truncate">{p.overrideText}</p>
                    <Badge variant="outline" className="text-xs mt-0.5">{p.category}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Central Memory & Token Budget section */}
        <div className="space-y-3 pt-4 border-t">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <span>Central Memory</span>
              <Badge variant="secondary">{memories.length}</Badge>
              {learningPairsCount > 0 && (
                <Badge variant="outline" className="text-xs">{learningPairsCount} learned corrections</Badge>
              )}
            </h3>
            {budget && (
              <span className="text-xs text-muted-foreground">
                Budget: {budget.tokensUsedThisMonth.toLocaleString()} / {budget.monthlyTokenCap.toLocaleString()} tokens
              </span>
            )}
          </div>
          {memories.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-3">
              No durable organization facts stored yet. Facts learned from verified tool executions appear here.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {memories.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 p-2 border rounded-md text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium truncate">{m.skillSlug}</span>
                      {m.meta?.layer && <Badge variant="outline" className="text-[10px]">{m.meta.layer}</Badge>}
                      {m.meta?.module && <Badge variant="secondary" className="text-[10px]">{m.meta.module}</Badge>}
                    </div>
                    <p className="text-muted-foreground truncate mt-0.5">{JSON.stringify(m.facts)}</p>
                  </div>
                  <button
                    onClick={() => deleteMemoryEntry(m.skillSlug)}
                    className="p-1 text-muted-foreground hover:text-red-600 shrink-0"
                    title="Delete memory"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
