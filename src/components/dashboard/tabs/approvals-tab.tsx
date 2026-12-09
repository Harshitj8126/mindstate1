"use client"

import { useEffect, useState, useCallback } from "react"
import {
  ShieldCheck, Check, X, Zap, Bot, Brain, MessageSquare, TrendingUp,
  Lightbulb, AlertTriangle, Clock, Sparkles, Loader2, RefreshCw,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Types ──────────────────────────────────────────────────────────────────
interface Proposal {
  id: string
  proposalType: string
  title: string
  description: string
  actionData: string
  status: string
  autonomyTier: number
  priority: string
  approvedBy: string | null
  approvedAt: string | null
  executedAt: string | null
  result: string | null
  createdAt: string
}

interface CopilotApproval {
  id: string
  sessionId: string
  proposal: {
    command?: string
    preview?: string
    plan?: Array<{ toolSlug: string; args?: any }>
  } | null
  status: string
  createdAt: string
  expiresAt?: string | null
}

// ─── Constants ──────────────────────────────────────────────────────────────
const PROPOSAL_TYPE_META: Record<string, { label: string; icon: any; color: string }> = {
  broadcast: { label: "Broadcast", icon: MessageSquare, color: "bg-blue-100 text-blue-700" },
  reminder: { label: "Reminder", icon: Clock, color: "bg-purple-100 text-purple-700" },
  reorder: { label: "Reorder", icon: TrendingUp, color: "bg-amber-100 text-amber-700" },
  followup: { label: "Follow-up", icon: Bot, color: "bg-pink-100 text-pink-700" },
  insight: { label: "Insight", icon: Brain, color: "bg-green-100 text-green-700" },
  recommendation: { label: "Recommendation", icon: Sparkles, color: "bg-indigo-100 text-indigo-700" },
}

const PRIORITY_META: Record<string, { label: string; color: string }> = {
  urgent: { label: "Urgent", color: "bg-red-100 text-red-700" },
  high: { label: "High", color: "bg-orange-100 text-orange-700" },
  medium: { label: "Medium", color: "bg-amber-100 text-amber-700" },
  low: { label: "Low", color: "bg-gray-100 text-gray-700" },
}

const AUTONOMY_TIERS = [
  { tier: 0, label: "Auto", desc: "Executes without asking" },
  { tier: 1, label: "Notify", desc: "Acts + notifies owner" },
  { tier: 2, label: "Approve", desc: "Waits for owner approval" },
  { tier: 3, label: "Must Act", desc: "Owner must execute" },
]

const STATUS_META: Record<string, { label: string; color: string }> = {
  pending: { label: "Pending", color: "bg-amber-100 text-amber-700" },
  approved: { label: "Approved", color: "bg-blue-100 text-blue-700" },
  rejected: { label: "Rejected", color: "bg-gray-200 text-gray-600" },
  executed: { label: "Executed", color: "bg-green-100 text-green-700" },
  expired: { label: "Expired", color: "bg-red-100 text-red-700" },
}

// ─── Main Tab ──────────────────────────────────────────────────────────────────
export function ApprovalsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [copilotApprovals, setCopilotApprovals] = useState<CopilotApproval[]>([])
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected: 0, executed: 0 })
  const [filter, setFilter] = useState<string>("pending")
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    const copilotStatus = filter === "executed" ? "approved" : filter
    Promise.all([
      api.get<{ proposals: Proposal[]; counts: typeof counts }>(`/api/v1/ops/approvals?status=${filter}`),
      api.get<{ approvals: CopilotApproval[] }>(`/api/v1/copilot/approvals?status=${copilotStatus}`).catch(() => ({ approvals: [] })),
    ]).then(([d, c]) => {
      setProposals(d.proposals || [])
      setCopilotApprovals(c.approvals || [])
      if (d.counts) setCounts(d.counts)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [filter])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const handler = () => load()
    window.addEventListener("copilot:approval:changed", handler)
    return () => window.removeEventListener("copilot:approval:changed", handler)
  }, [load])

  const handleCopilotAction = async (id: string, action: "approve" | "reject") => {
    setBusyId(id)
    try {
      const res = await api.post<{ message?: string }>(`/api/v1/copilot/approvals/${id}/${action}`, {})
      toast.success(res.message || `Copilot plan ${action}d`)
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusyId(null)
    }
  }

  const handleAction = async (id: string, action: "approve" | "reject" | "execute") => {
    setBusyId(id)
    try {
      const res = await api.post<{ proposal: Proposal; result?: string }>(`/api/v1/ops/approvals`, { proposalId: id, action })
      if (action === "execute") {
        toast.success(res.result || "Executed")
      } else {
        toast.success(`Proposal ${action}d`)
      }
      load(); onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setBusyId(null)
    }
  }

  const filtered = proposals

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">AI Action Approvals</div>
              <div className="text-sm text-muted-foreground">Every AI-proposed action — broadcast, reminder, recommendation — appears here. Approve, reject, or auto-execute.</div>
            </div>
          </div>
          <Button onClick={load} variant="outline" disabled={loading}>
            <RefreshCw className={cn("w-4 h-4 mr-2", loading && "animate-spin")} />
            Refresh
          </Button>
        </CardContent>
      </Card>

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Pending Approval" value={counts.pending} icon={AlertTriangle} accent />
        <StatCard label="Approved" value={counts.approved} icon={Check} />
        <StatCard label="Executed" value={counts.executed} icon={Zap} />
        <StatCard label="Rejected" value={counts.rejected} icon={X} />
      </div>

      {/* Filter tabs */}
      <Tabs value={filter} onValueChange={setFilter}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="pending">Pending ({counts.pending})</TabsTrigger>
          <TabsTrigger value="approved">Approved ({counts.approved})</TabsTrigger>
          <TabsTrigger value="executed">Executed ({counts.executed})</TabsTrigger>
          <TabsTrigger value="rejected">Rejected ({counts.rejected})</TabsTrigger>
          <TabsTrigger value="all">All</TabsTrigger>
        </TabsList>
        <TabsContent value={filter} className="mt-4">
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : filtered.length === 0 && copilotApprovals.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <ShieldCheck className="w-10 h-10 mx-auto mb-2 opacity-30" />
                <div className="font-medium text-sm">No {filter === "all" ? "" : filter} proposals</div>
                <div className="text-xs text-muted-foreground mt-1">
                  {filter === "pending"
                    ? "When the AI proposes an action (broadcast, reminder, recommendation), it'll show up here for your approval."
                    : "Past approvals/rejections/executions will appear here."}
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-3">
              {copilotApprovals.map((ca) => {
                const isBusy = busyId === ca.id
                const steps = ca.proposal?.plan || []
                return (
                  <Card key={`copilot-${ca.id}`} className="border-brand/30 hover:shadow-sm transition-shadow">
                    <CardContent className="p-4">
                      <div className="flex items-start gap-3">
                        <div className="flex items-center justify-center w-9 h-9 rounded-lg shrink-0 bg-brand/10 text-brand">
                          <Sparkles className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-3 mb-1">
                            <div className="min-w-0">
                              <div className="font-medium text-sm">
                                Copilot Plan: {ca.proposal?.command || "Action confirmation"}
                              </div>
                              <div className="text-xs text-muted-foreground mt-0.5">
                                {ca.proposal?.preview || `${steps.length} step(s) awaiting confirmation`}
                              </div>
                            </div>
                            <Badge variant="outline" className="text-[10px] shrink-0">Central Copilot</Badge>
                          </div>
                          {steps.length > 0 && (
                            <div className="mt-2 space-y-1">
                              {steps.map((s, idx) => (
                                <div key={idx} className="text-[11px] font-mono bg-muted/40 px-2 py-1 rounded truncate">
                                  {idx + 1}. {s.toolSlug}({JSON.stringify(s.args || {})})
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-3 flex-wrap text-[11px] text-muted-foreground mt-2">
                            <Badge className={cn("text-[10px]", (STATUS_META[ca.status] || STATUS_META.pending).color)}>
                              {(STATUS_META[ca.status] || STATUS_META.pending).label}
                            </Badge>
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {new Date(ca.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </div>
                          {ca.status === "pending" && (
                            <div className="flex items-center gap-2 mt-3 flex-wrap">
                              <Button
                                size="sm"
                                onClick={() => handleCopilotAction(ca.id, "approve")}
                                disabled={isBusy}
                                className="bg-brand hover:bg-brand/90 text-brand-foreground"
                              >
                                {isBusy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Zap className="w-3.5 h-3.5 mr-1" />}
                                Approve & Execute
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleCopilotAction(ca.id, "reject")}
                                disabled={isBusy}
                              >
                                <X className="w-3.5 h-3.5 mr-1" /> Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
              {filtered.map((p) => {
                const typeMeta = PROPOSAL_TYPE_META[p.proposalType] || PROPOSAL_TYPE_META.recommendation
                const TypeIcon = typeMeta.icon
                const priorityMeta = PRIORITY_META[p.priority] || PRIORITY_META.medium
                const statusMeta = STATUS_META[p.status] || STATUS_META.pending
                const autonomy = AUTONOMY_TIERS.find((a) => a.tier === p.autonomyTier) || AUTONOMY_TIERS[2]
                const actionData = safeParseJSON(p.actionData)
                const isBusy = busyId === p.id
                return (
                  <Card key={p.id} className="hover:shadow-sm transition-shadow">
                    <CardContent className="p-4">
                      <div className="flex items-start gap-3">
                        <div className={cn("flex items-center justify-center w-9 h-9 rounded-lg shrink-0", typeMeta.color)}>
                          <TypeIcon className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          {/* Title row */}
                          <div className="flex items-start justify-between gap-3 mb-1">
                            <div className="min-w-0">
                              <div className="font-medium text-sm">{p.title}</div>
                              <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{p.description}</div>
                            </div>
                            <div className="flex flex-col gap-1 items-end shrink-0">
                              <Badge className={cn("text-[10px]", priorityMeta.color)}>{priorityMeta.label}</Badge>
                              <Badge variant="outline" className="text-[10px]">{autonomy.label} · Tier {autonomy.tier}</Badge>
                            </div>
                          </div>

                          {/* Meta row */}
                          <div className="flex items-center gap-3 flex-wrap text-[11px] text-muted-foreground mt-2">
                            <Badge variant="secondary" className="text-[10px]">{typeMeta.label}</Badge>
                            <Badge className={cn("text-[10px]", statusMeta.color)}>{statusMeta.label}</Badge>
                            {actionData.recipientCount !== undefined && (
                              <span>👥 {actionData.recipientCount} recipients</span>
                            )}
                            {actionData.customerId && (
                              <span>Customer: {actionData.customerName || actionData.customerId.slice(-6)}</span>
                            )}
                            <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{new Date(p.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                          </div>

                          {/* Result message if executed/rejected */}
                          {p.result && (
                            <div className={cn(
                              "mt-2 p-2 rounded text-xs",
                              p.status === "executed" ? "bg-green-50 text-green-700" :
                              p.status === "rejected" ? "bg-red-50 text-red-700" : "bg-secondary/50"
                            )}>
                              {p.result}
                            </div>
                          )}

                          {/* Action buttons */}
                          {p.status === "pending" && (
                            <div className="flex items-center gap-2 mt-3 flex-wrap">
                              <Button
                                size="sm"
                                onClick={() => handleAction(p.id, "execute")}
                                disabled={isBusy}
                                className="bg-brand hover:bg-brand/90 text-brand-foreground"
                              >
                                {isBusy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Zap className="w-3.5 h-3.5 mr-1" />}
                                Approve & Execute
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleAction(p.id, "approve")}
                                disabled={isBusy}
                              >
                                <Check className="w-3.5 h-3.5 mr-1" /> Approve Only
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleAction(p.id, "reject")}
                                disabled={isBusy}
                              >
                                <X className="w-3.5 h-3.5 mr-1" /> Reject
                              </Button>
                            </div>
                          )}
                          {p.status === "approved" && (
                            <div className="flex items-center gap-2 mt-3 flex-wrap">
                              <Button
                                size="sm"
                                onClick={() => handleAction(p.id, "execute")}
                                disabled={isBusy}
                                className="bg-brand hover:bg-brand/90 text-brand-foreground"
                              >
                                {isBusy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Zap className="w-3.5 h-3.5 mr-1" />}
                                Execute Now
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Autonomy tier legend */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Lightbulb className="w-4 h-4" /> Autonomy Tiers — How the AI decides
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {AUTONOMY_TIERS.map((t) => (
              <div key={t.tier} className="p-3 rounded-lg border bg-secondary/30">
                <div className="flex items-center gap-2 mb-1">
                  <Badge variant="outline" className="text-[10px]">Tier {t.tier}</Badge>
                  <span className="text-sm font-medium">{t.label}</span>
                </div>
                <div className="text-xs text-muted-foreground">{t.desc}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Helper ──────────────────────────────────────────────────────────────────
function safeParseJSON(s: string): Record<string, any> {
  try { return JSON.parse(s) as Record<string, any> } catch { return {} }
}
