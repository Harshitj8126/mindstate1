"use client"

import { useEffect, useState, useRef, useCallback } from "react"
import {
  Upload, FileText, Trash2, Loader2, CheckCircle2, AlertCircle, Search, File,
  Folder, FolderOpen, Plus, FolderPlus, ChevronRight,
  HelpCircle, Sparkles, BookOpen, Pencil, Power, ThumbsUp, ThumbsDown,
  Brain, Clock, Check, MessageSquareText, ListFilter,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ──────────────────────────────────────────────────────────────────

interface Doc {
  id: string
  originalName: string
  fileType: string
  status: string
  chunkCount: number
  pageCount: number
  errorMessage: string | null
  createdAt: string
  chatbotId: string
  folderId: string | null
  folder: { id: string; name: string; description: string | null; color: string } | null
}

interface Folder {
  id: string
  name: string
  description: string | null
  color: string
  icon: string
  _count: { documents: number }
}

interface QA {
  id: string
  tenantId: string
  chatbotId: string | null
  question: string
  answer: string
  source: string
  proposalId: string | null
  isActive: boolean
  hasEmbedding: boolean
  lastModifiedAt: string
  createdAt: string
  updatedAt: string
}

interface Proposal {
  id: string
  tenantId: string
  conversationId: string
  question: string
  answer: string
  confidence: number
  reasoning: string | null
  status: string
  reviewedBy: string | null
  reviewedAt: string | null
  approvedQAId: string | null
  createdAt: string
  updatedAt: string
}

interface ProposalStats {
  pending: number
  approved: number
  rejected: number
  expired: number
  total: number
}

interface KBStats {
  totalQAPairs: number
  activeQAPairs: number
  manualQAPairs: number
  selfLearningQAPairs: number
  totalDocuments: number
  totalChunks: number
  pendingProposals: number
  approvedProposals: number
  rejectedProposals: number
  lastSelfLearningRunAt: string | null
  proposalStats: ProposalStats
}

interface SelfLearningPassResult {
  conversationsProcessed: number
  conversationsSkipped: number
  proposalsCreated: number
  proposalsSkipped: number
  errors: number
  details: Array<{
    conversationId: string
    extracted: number
    created: number
    skipped: number
    error?: string
  }>
}

interface UnifiedKnowledgeItem {
  type: "qa" | "document"
  id: string
  title: string
  preview: string
  source: string
  status: string
  chatbotId: string | null
  folderId: string | null
  folderName: string | null
  fileType: string | null
  chunkCount: number | null
  pageCount: number | null
  createdAt: string
  lastModifiedAt: string
}

const FOLDER_COLORS = ["#145A32", "#C19A6B", "#8B4513", "#2F4F4F", "#800020", "#1A1A18", "#4A5D23", "#6B4423"]

// ─── Main Tab component (4 sub-tabs) ─────────────────────────────────────────

export function KnowledgeBaseTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [subTab, setSubTab] = useState<string>("documents")

  return (
    <Tabs value={subTab} onValueChange={setSubTab} className="space-y-4">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="qa" className="gap-1.5">
          <HelpCircle className="w-4 h-4" /> Q&A Pairs
        </TabsTrigger>
        <TabsTrigger value="documents" className="gap-1.5">
          <FileText className="w-4 h-4" /> Documents
        </TabsTrigger>
        <TabsTrigger value="self-learning" className="gap-1.5">
          <Sparkles className="w-4 h-4" /> Self-Learning
        </TabsTrigger>
        <TabsTrigger value="all" className="gap-1.5">
          <BookOpen className="w-4 h-4" /> All Knowledge
        </TabsTrigger>
      </TabsList>

      <TabsContent value="qa" className="outline-none">
        <QAPairsContent me={me} />
      </TabsContent>

      <TabsContent value="documents" className="outline-none">
        <DocumentsContent me={me} onRefresh={onRefresh} />
      </TabsContent>

      <TabsContent value="self-learning" className="outline-none">
        <SelfLearningContent />
      </TabsContent>

      <TabsContent value="all" className="outline-none">
        <AllKnowledgeContent me={me} />
      </TabsContent>
    </Tabs>
  )
}

// ─── Sub-tab A: Q&A Pairs ─────────────────────────────────────────────────────

function QAPairsContent({ me }: { me: MeResponse }) {
  const [qaList, setQaList] = useState<QA[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [sourceFilter, setSourceFilter] = useState<string>("all")
  const [showDialog, setShowDialog] = useState(false)
  const [editing, setEditing] = useState<QA | null>(null)
  const [form, setForm] = useState({ question: "", answer: "" })
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<QA | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ items: QA[]; total: number }>(
      `/api/v1/kb/qa?pageSize=100`
    ).then((d) => setQaList(d.items)).catch(() => {
      toast.error("Failed to load Q&A pairs")
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  // Filter on the client (search + source) — the backend supports these as
  // query params too, but client-side filtering is snappier for small lists.
  const filtered = qaList.filter((qa) => {
    const s = search.trim().toLowerCase()
    const matchesSearch = !s ||
      qa.question.toLowerCase().includes(s) ||
      qa.answer.toLowerCase().includes(s)
    const matchesSource = sourceFilter === "all" || qa.source === sourceFilter
    return matchesSearch && matchesSource
  })

  const openCreate = () => {
    setEditing(null)
    setForm({ question: "", answer: "" })
    setShowDialog(true)
  }

  const openEdit = (qa: QA) => {
    setEditing(qa)
    setForm({ question: qa.question, answer: qa.answer })
    setShowDialog(true)
  }

  const handleSave = async () => {
    const q = form.question.trim()
    const a = form.answer.trim()
    if (!q) { toast.error("Question is required"); return }
    if (!a) { toast.error("Answer is required"); return }
    if (q.length > 2000) { toast.error("Question must be ≤ 2000 chars"); return }
    if (a.length > 8000) { toast.error("Answer must be ≤ 8000 chars"); return }
    setSaving(true)
    try {
      if (editing) {
        const res = await api.patch<{ qa: QA }>(`/api/v1/kb/qa/${editing.id}`, {
          question: q, answer: a,
        })
        setQaList((prev) => prev.map((x) => x.id === editing.id ? res.qa : x))
        toast.success("Q&A pair updated — chatbot will use the new answer on the next question")
      } else {
        const res = await api.post<{ qa: QA }>("/api/v1/kb/qa", {
          question: q, answer: a,
          chatbotId: me.chatbot?.id ?? null,
        })
        setQaList((prev) => [res.qa, ...prev])
        toast.success("Q&A pair added — chatbot can now answer this question")
      }
      setShowDialog(false)
      setForm({ question: "", answer: "" })
      setEditing(null)
    } catch (err: any) {
      toast.error(err.message || "Failed to save Q&A pair")
    } finally {
      setSaving(false)
    }
  }

  const handleToggleActive = async (qa: QA) => {
    setTogglingId(qa.id)
    // Optimistic update
    const next = !qa.isActive
    setQaList((prev) => prev.map((x) => x.id === qa.id ? { ...x, isActive: next } : x))
    try {
      await api.patch<{ qa: QA }>(`/api/v1/kb/qa/${qa.id}`, { isActive: next })
      toast.success(next ? "Q&A pair enabled" : "Q&A pair disabled (chatbot will skip this question)")
    } catch (err: any) {
      // Revert
      setQaList((prev) => prev.map((x) => x.id === qa.id ? { ...x, isActive: !next } : x))
      toast.error(err.message || "Failed to toggle Q&A pair")
    } finally {
      setTogglingId(null)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await api.delete(`/api/v1/kb/qa/${deleteTarget.id}`)
      setQaList((prev) => prev.filter((x) => x.id !== deleteTarget.id))
      toast.success("Q&A pair deleted — chatbot will no longer answer this question")
      setDeleteTarget(null)
    } catch (err: any) {
      toast.error(err.message || "Failed to delete Q&A pair")
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold">Q&A Pairs</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Add direct question→answer pairs. These compete with documents in the retrieval pipeline — the best match wins.
          </p>
        </div>
        <Button onClick={openCreate} className="bg-brand hover:bg-brand/90 text-brand-foreground w-fit">
          <Plus className="w-4 h-4 mr-1" /> Add Q&A Pair
        </Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Total</div>
          <div className="text-lg sm:text-2xl font-bold truncate">{qaList.length}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Active</div>
          <div className="text-lg sm:text-2xl font-bold truncate text-emerald-700">{qaList.filter((q) => q.isActive).length}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Manual</div>
          <div className="text-lg sm:text-2xl font-bold truncate">{qaList.filter((q) => q.source === "manual").length}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Self-Learned</div>
          <div className="text-lg sm:text-2xl font-bold truncate">{qaList.filter((q) => q.source === "self_learning").length}</div>
        </CardContent></Card>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <CardTitle className="text-base">All Q&A Pairs ({filtered.length})</CardTitle>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search Q&A…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9 h-8 text-sm w-full sm:w-56"
                />
              </div>
              <Select value={sourceFilter} onValueChange={setSourceFilter}>
                <SelectTrigger className="h-8 text-sm w-full sm:w-40">
                  <SelectValue placeholder="Source" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sources</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                  <SelectItem value="self_learning">Self-Learning</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-10">
              <HelpCircle className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
              <div className="text-sm font-medium mb-1">
                {qaList.length === 0 ? "No Q&A pairs yet" : "No matches"}
              </div>
              <div className="text-xs text-muted-foreground mb-3">
                {qaList.length === 0
                  ? "Add your first question→answer pair so the chatbot can answer it instantly."
                  : "Try a different search or filter."}
              </div>
              {qaList.length === 0 && (
                <Button size="sm" onClick={openCreate} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  <Plus className="w-4 h-4 mr-1" /> Add First Q&A Pair
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1 -mr-1">
              {filtered.map((qa) => (
                <div key={qa.id} className="border rounded-lg p-3 hover:bg-accent/30 transition-colors">
                  <div className="flex items-start gap-3">
                    <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-secondary shrink-0">
                      <MessageSquareText className="w-4 h-4 text-muted-foreground" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium break-words">{qa.question}</div>
                      <div className="text-xs text-muted-foreground mt-1 line-clamp-2 break-words">{qa.answer}</div>
                      <div className="flex items-center gap-2 flex-wrap mt-2">
                        <SourceBadge source={qa.source} />
                        <Badge variant={qa.isActive ? "secondary" : "outline"} className={cn("text-[10px]", qa.isActive ? "bg-emerald-100 text-emerald-700" : "text-muted-foreground")}>
                          {qa.isActive ? "Active" : "Disabled"}
                        </Badge>
                        {!qa.hasEmbedding && (
                          <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300">
                            Keyword-only
                          </Badge>
                        )}
                        <span className="text-[10px] text-muted-foreground">
                          Modified {new Date(qa.lastModifiedAt).toLocaleDateString()} {new Date(qa.lastModifiedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="flex items-center gap-1.5 pr-1">
                        <Switch
                          checked={qa.isActive}
                          disabled={togglingId === qa.id}
                          onCheckedChange={() => handleToggleActive(qa)}
                          aria-label={qa.isActive ? "Disable Q&A pair" : "Enable Q&A pair"}
                        />
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => openEdit(qa)} aria-label="Edit Q&A pair">
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(qa)} aria-label="Delete Q&A pair" className="text-red-500 hover:text-red-600 hover:bg-red-50">
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Dialog */}
      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Q&A Pair" : "Add Q&A Pair"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Update the question or answer. The chatbot will use the new answer on the very next customer question (cache is invalidated)."
                : "Add a direct question→answer pair. The chatbot will answer this question instantly when a customer asks something semantically similar."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label>Question *</Label>
              <Textarea
                value={form.question}
                onChange={(e) => setForm({ ...form, question: e.target.value })}
                rows={2}
                placeholder="e.g. What are your delivery hours?"
                maxLength={2000}
              />
              <div className="text-[10px] text-muted-foreground text-right">{form.question.length}/2000</div>
            </div>
            <div className="space-y-1.5">
              <Label>Answer *</Label>
              <Textarea
                value={form.answer}
                onChange={(e) => setForm({ ...form, answer: e.target.value })}
                rows={5}
                placeholder="e.g. We deliver from 9 AM to 9 PM, Monday to Saturday. Sunday deliveries are available between 10 AM and 6 PM."
                maxLength={8000}
              />
              <div className="text-[10px] text-muted-foreground text-right">{form.answer.length}/8000</div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDialog(false)} disabled={saving}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this Q&A pair?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove the question and answer from your knowledge base. The chatbot will no longer answer this question. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteTarget && (
            <div className="rounded-md border p-2.5 text-xs">
              <div className="font-medium break-words">{deleteTarget.question}</div>
              <div className="text-muted-foreground line-clamp-2 mt-1 break-words">{deleteTarget.answer}</div>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {deleting ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─── Sub-tab B: Self-Learning ────────────────────────────────────────────────

function SelfLearningContent() {
  const [stats, setStats] = useState<KBStats | null>(null)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [lastRunSummary, setLastRunSummary] = useState<SelfLearningPassResult | null>(null)
  const [actingId, setActingId] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    Promise.all([
      api.get<KBStats>("/api/v1/kb/stats").catch(() => null),
      api.get<{ items: Proposal[]; total: number; stats: ProposalStats }>("/api/v1/kb/self-learning/proposals?status=pending&pageSize=100").catch(() => null),
    ]).then(([s, p]) => {
      if (s) setStats(s)
      if (p) {
        setProposals(p.items)
        // p.stats is the live count from the proposals endpoint
        if (s && p.stats) {
          setStats((prev) => prev ? { ...prev, proposalStats: p.stats!, pendingProposals: p.stats!.pending } : prev)
        }
      }
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleRun = async () => {
    setRunning(true)
    setLastRunSummary(null)
    try {
      const result = await api.post<SelfLearningPassResult>("/api/v1/kb/self-learning/run")
      setLastRunSummary(result)
      toast.success(`Self-learning pass complete — ${result.proposalsCreated} new proposal${result.proposalsCreated === 1 ? "" : "s"} created`)
      load()
    } catch (err: any) {
      toast.error(err.message || "Self-learning pass failed")
    } finally {
      setRunning(false)
    }
  }

  const handleApprove = async (proposal: Proposal) => {
    setActingId(proposal.id)
    try {
      await api.post(`/api/v1/kb/self-learning/proposals/${proposal.id}/approve`)
      setProposals((prev) => prev.filter((p) => p.id !== proposal.id))
      toast.success("Q&A pair added to knowledge base")
      load()
    } catch (err: any) {
      toast.error(err.message || "Failed to approve proposal")
    } finally {
      setActingId(null)
    }
  }

  const handleReject = async (proposal: Proposal) => {
    setActingId(proposal.id)
    try {
      await api.post(`/api/v1/kb/self-learning/proposals/${proposal.id}/reject`)
      setProposals((prev) => prev.filter((p) => p.id !== proposal.id))
      toast.success("Proposal rejected")
      load()
    } catch (err: any) {
      toast.error(err.message || "Failed to reject proposal")
    } finally {
      setActingId(null)
    }
  }

  const pending = stats?.pendingProposals ?? proposals.length
  const approved = stats?.approvedProposals ?? 0
  const rejected = stats?.rejectedProposals ?? 0

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-brand" /> Self-Learning
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            We scan your resolved conversations weekly and propose Q&amp;A pairs for you to approve. You&apos;re always in the loop — nothing is auto-added.
          </p>
        </div>
        <Button onClick={handleRun} disabled={running} className="bg-brand hover:bg-brand/90 text-brand-foreground w-fit">
          {running ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Brain className="w-4 h-4 mr-1" />}
          {running ? "Scanning conversations…" : "Run Self-Learning Now"}
        </Button>
      </div>

      {/* Stats card */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Pending</div>
          <div className="text-lg sm:text-2xl font-bold truncate text-amber-700">{pending}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Approved</div>
          <div className="text-lg sm:text-2xl font-bold truncate text-emerald-700">{approved}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Rejected</div>
          <div className="text-lg sm:text-2xl font-bold truncate text-red-700">{rejected}</div>
        </CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-muted-foreground">Last Run</div>
          <div className="text-sm sm:text-base font-medium truncate">
            {stats?.lastSelfLearningRunAt
              ? new Date(stats.lastSelfLearningRunAt).toLocaleDateString()
              : <span className="text-muted-foreground text-xs">Never</span>}
          </div>
        </CardContent></Card>
      </div>

      {/* Last run summary */}
      {lastRunSummary && (
        <Card className="border-emerald-200 bg-emerald-50/50">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm">
                <div className="font-medium text-emerald-800">
                  Pass complete — {lastRunSummary.proposalsCreated} new proposal{lastRunSummary.proposalsCreated === 1 ? "" : "s"} created
                </div>
                <div className="text-muted-foreground mt-0.5">
                  Conversations processed: {lastRunSummary.conversationsProcessed} · Skipped: {lastRunSummary.conversationsSkipped} ·
                  Proposals skipped (duplicates): {lastRunSummary.proposalsSkipped}
                  {lastRunSummary.errors > 0 && <> · Errors: {lastRunSummary.errors}</>}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pending proposals */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-700" />
            Pending Proposals ({proposals.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading proposals…</div>
          ) : proposals.length === 0 ? (
            <div className="text-center py-10">
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-600/50 mb-3" />
              <div className="text-sm font-medium mb-1">All caught up</div>
              <div className="text-xs text-muted-foreground mb-3">
                No pending proposals. Run a self-learning pass to scan recent conversations for new Q&amp;A opportunities.
              </div>
              <Button size="sm" onClick={handleRun} disabled={running} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                {running ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Brain className="w-4 h-4 mr-1" />}
                {running ? "Scanning…" : "Scan Now"}
              </Button>
            </div>
          ) : (
            <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1 -mr-1">
              {proposals.map((p) => (
                <div key={p.id} className="border rounded-lg p-3">
                  <div className="flex items-start gap-3">
                    <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-amber-100 shrink-0">
                      <Sparkles className="w-4 h-4 text-amber-700" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <ConfidenceBadge confidence={p.confidence} />
                        <span className="text-[10px] text-muted-foreground">
                          Created {new Date(p.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="text-sm font-medium break-words">{p.question}</div>
                      <div className="text-xs text-muted-foreground mt-1 break-words whitespace-pre-wrap">{p.answer}</div>
                      {p.reasoning && (
                        <div className="text-[11px] text-muted-foreground mt-2 italic border-l-2 border-amber-200 pl-2 break-words">
                          <strong className="not-italic">AI reasoning:</strong> {p.reasoning}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-3 pl-12">
                    <Button
                      size="sm"
                      onClick={() => handleApprove(p)}
                      disabled={actingId === p.id}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      {actingId === p.id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ThumbsUp className="w-3.5 h-3.5 mr-1" />}
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleReject(p)}
                      disabled={actingId === p.id}
                      className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      {actingId === p.id ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ThumbsDown className="w-3.5 h-3.5 mr-1" />}
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Sub-tab C: All Knowledge (unified view) ──────────────────────────────────

function AllKnowledgeContent({ me: _me }: { me: MeResponse }) {
  const [items, setItems] = useState<UnifiedKnowledgeItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [typeFilter, setTypeFilter] = useState<string>("all")
  const [sourceFilter, setSourceFilter] = useState<string>("all")

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ items: UnifiedKnowledgeItem[]; total: number }>(
      "/api/v1/kb/knowledge?pageSize=100"
    ).then((d) => setItems(d.items)).catch(() => {
      toast.error("Failed to load unified knowledge list")
    }).finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const filtered = items.filter((it) => {
    const s = search.trim().toLowerCase()
    const matchesSearch = !s ||
      it.title.toLowerCase().includes(s) ||
      it.preview.toLowerCase().includes(s)
    const matchesType = typeFilter === "all" || it.type === typeFilter
    const matchesSource = sourceFilter === "all" || it.source === sourceFilter
    return matchesSearch && matchesType && matchesSource
  })

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-base font-semibold flex items-center gap-1.5">
          <BookOpen className="w-4 h-4 text-brand" /> All Knowledge
        </h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          Everything your chatbot knows — Q&amp;A pairs and documents in one searchable list.
        </p>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search across all knowledge…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9 h-9 text-sm"
                />
              </div>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="h-9 text-sm w-full sm:w-36">
                  <ListFilter className="w-3.5 h-3.5 mr-1.5" />
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="qa">Q&A pairs</SelectItem>
                  <SelectItem value="document">Documents</SelectItem>
                </SelectContent>
              </Select>
              <Select value={sourceFilter} onValueChange={setSourceFilter}>
                <SelectTrigger className="h-9 text-sm w-full sm:w-36">
                  <SelectValue placeholder="Source" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All sources</SelectItem>
                  <SelectItem value="manual">Manual</SelectItem>
                  <SelectItem value="self_learning">Self-Learning</SelectItem>
                  <SelectItem value="upload">Upload</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <CardTitle className="text-base font-normal text-muted-foreground">
              {filtered.length} item{filtered.length === 1 ? "" : "s"}
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-10">
              <BookOpen className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
              <div className="text-sm font-medium mb-1">
                {items.length === 0 ? "No knowledge yet" : "No matches"}
              </div>
              <div className="text-xs text-muted-foreground">
                {items.length === 0
                  ? "Add Q&A pairs or upload documents to build your chatbot's knowledge base."
                  : "Try a different search or filter combination."}
              </div>
            </div>
          ) : (
            <div className="space-y-2 max-h-[65vh] overflow-y-auto pr-1 -mr-1">
              {filtered.map((it) => (
                <div key={`${it.type}-${it.id}`} className="flex items-start gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors">
                  <div className={cn(
                    "flex items-center justify-center w-10 h-10 rounded-lg shrink-0",
                    it.type === "qa" ? "bg-secondary" : "bg-brand/10"
                  )}>
                    {it.type === "qa"
                      ? <MessageSquareText className="w-5 h-5 text-muted-foreground" />
                      : <File className="w-5 h-5 text-brand" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium break-words">{it.title}</div>
                    <div className="text-xs text-muted-foreground mt-0.5 line-clamp-2 break-words">{it.preview}</div>
                    <div className="flex items-center gap-2 flex-wrap mt-1.5">
                      <Badge variant="outline" className={cn("text-[10px]", it.type === "qa" ? "text-foreground" : "text-brand border-brand/30")}>
                        {it.type === "qa" ? "Q&A" : "Document"}
                      </Badge>
                      <SourceBadge source={it.source} />
                      <StatusBadge status={it.status} />
                      {it.fileType && (
                        <span className="text-[10px] uppercase text-muted-foreground">{it.fileType}</span>
                      )}
                      {it.chunkCount != null && it.chunkCount > 0 && (
                        <span className="text-[10px] text-muted-foreground">{it.chunkCount} chunks</span>
                      )}
                      {it.pageCount != null && it.pageCount > 0 && (
                        <span className="text-[10px] text-muted-foreground">{it.pageCount} pages</span>
                      )}
                      {it.folderName && (
                        <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                          <Folder className="w-2.5 h-2.5" /> {it.folderName}
                        </span>
                      )}
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(it.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Sub-tab D: Documents (existing functionality — preserved) ──────────────────

function DocumentsContent({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [folders, setFolders] = useState<Folder[]>([])
  const [agents, setAgents] = useState<any[]>([])
  const [selectedAgentId, setSelectedAgentId] = useState<string | undefined>(me.chatbot?.id)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [search, setSearch] = useState("")
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null)
  const [showFolderDialog, setShowFolderDialog] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  // Folder form
  const [folderForm, setFolderForm] = useState({ name: "", description: "", color: "#145A32", icon: "folder" })

  const loadAgents = () => {
    api.get<{ chatbots: any[] }>("/api/v1/chatbots").then((d) => {
      setAgents(d.chatbots)
      if (!selectedAgentId && d.chatbots.length > 0) {
        const current = d.chatbots.find((b) => b.id === me.chatbot?.id) || d.chatbots[0]
        setSelectedAgentId(current.id)
      }
    }).catch(() => {})
  }

  const loadDocs = () => {
    api.get<{ documents: Doc[] }>("/api/v1/documents").then((d) => setDocs(d.documents)).catch(() => {}).finally(() => setLoading(false))
  }

  const loadFolders = () => {
    api.get<{ folders: Folder[] }>("/api/v1/folders").then((d) => setFolders(d.folders)).catch(() => {})
  }

  useEffect(() => { loadAgents(); loadDocs(); loadFolders() }, [])

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !selectedAgentId) return
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("chatbotId", selectedAgentId)
      if (activeFolderId) formData.append("folderId", activeFolderId)
      const res = await api.upload<{ document: any }>("/api/v1/documents/upload", formData)
      toast.success(`"${file.name}" uploaded! ${res.document.chunkCount} chunks indexed.`)
      loadDocs()
      loadFolders()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"? This removes all indexed content.`)) return
    try {
      await api.delete(`/api/v1/documents/${id}`)
      toast.success("Document deleted")
      loadDocs()
      loadFolders()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleCreateFolder = async () => {
    if (!folderForm.name.trim()) return
    try {
      await api.post("/api/v1/folders", { ...folderForm, chatbotId: selectedAgentId })
      toast.success(`Folder "${folderForm.name}" created!`)
      setShowFolderDialog(false)
      setFolderForm({ name: "", description: "", color: "#145A32", icon: "folder" })
      loadFolders()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleDeleteFolder = async (id: string, name: string) => {
    if (!confirm(`Delete folder "${name}"? Documents will be moved to unorganized.`)) return
    try {
      await api.delete(`/api/v1/folders/${id}`)
      toast.success("Folder deleted")
      loadFolders()
      loadDocs()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  // Filter docs by selected agent AND active folder
  const agentDocs = selectedAgentId ? docs.filter((d) => d.chatbotId === selectedAgentId) : docs
  const folderDocs = activeFolderId
    ? agentDocs.filter((d) => d.folderId === activeFolderId)
    : agentDocs.filter((d) => !d.folderId) // "All Documents" shows only unorganized
  const filtered = folderDocs.filter((d) => d.originalName.toLowerCase().includes(search.toLowerCase()))
  const totalChunks = agentDocs.reduce((s, d) => s + d.chunkCount, 0)
  const totalPages = agentDocs.reduce((s, d) => s + d.pageCount, 0)

  const activeFolder = folders.find((f) => f.id === activeFolderId)

  return (
    <div className="space-y-6">
      {/* Folder breadcrumb / navigation */}
      <div className="flex items-center gap-2 text-sm">
        <button
          onClick={() => setActiveFolderId(null)}
          className={cn("flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-accent", !activeFolderId && "font-medium text-brand")}
        >
          <Folder className="w-4 h-4" /> All Documents
        </button>
        {activeFolder && (
          <>
            <ChevronRight className="w-3 h-3 text-muted-foreground" />
            <span className="flex items-center gap-1.5 px-2 py-1 rounded-lg font-medium text-brand">
              <FolderOpen className="w-4 h-4" /> {activeFolder.name}
            </span>
          </>
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Card><CardContent className="p-3 sm:p-4"><div className="text-[11px] sm:text-xs text-muted-foreground line-clamp-2 leading-tight">{activeFolder ? "Documents in Folder" : "Total Documents"}</div><div className="text-lg sm:text-2xl font-bold truncate">{filtered.length}</div></CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4"><div className="text-[11px] sm:text-xs text-muted-foreground line-clamp-2 leading-tight">Total Chunks</div><div className="text-lg sm:text-2xl font-bold truncate">{activeFolder ? folderDocs.reduce((s, d) => s + d.chunkCount, 0) : totalChunks}</div></CardContent></Card>
        <Card><CardContent className="p-3 sm:p-4"><div className="text-[11px] sm:text-xs text-muted-foreground line-clamp-2 leading-tight">Total Pages</div><div className="text-lg sm:text-2xl font-bold truncate">{activeFolder ? folderDocs.reduce((s, d) => s + d.pageCount, 0) : totalPages}</div></CardContent></Card>
      </div>

      {/* Folder grid (always show when not inside a folder — so user can create their first folder) */}
      {!activeFolderId && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2"><Folder className="w-4 h-4" /> Knowledge Folders ({folders.length})</CardTitle>
              <Dialog open={showFolderDialog} onOpenChange={setShowFolderDialog}>
                <DialogTrigger asChild>
                  <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground">
                    <FolderPlus className="w-4 h-4 mr-1" /> New Folder
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Create Knowledge Folder</DialogTitle>
                    <DialogDescription>Organize your documents into folders. The folder description tells the AI when to reference this folder's documents.</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-3 py-2">
                    <div className="space-y-1.5">
                      <Label>Folder Name *</Label>
                      <Input value={folderForm.name} onChange={(e) => setFolderForm({ ...folderForm, name: e.target.value })} placeholder="e.g. Warranty Cards, Employee Data, Past Orders" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Description (guides the AI)</Label>
                      <Textarea value={folderForm.description} onChange={(e) => setFolderForm({ ...folderForm, description: e.target.value })} rows={2} placeholder="e.g. Contains warranty information for all products. Refer when customers ask about warranty status, coverage, or expiry." />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Color</Label>
                      <div className="flex items-center gap-2 flex-wrap">
                        {FOLDER_COLORS.map((c) => (
                          <button key={c} onClick={() => setFolderForm({ ...folderForm, color: c })}
                            className={cn("w-8 h-8 rounded-full border-2", folderForm.color === c ? "border-foreground ring-2 ring-offset-2 ring-foreground" : "border-transparent")}
                            style={{ backgroundColor: c }} />
                        ))}
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setShowFolderDialog(false)}>Cancel</Button>
                    <Button onClick={handleCreateFolder} className="bg-brand hover:bg-brand/90 text-brand-foreground">Create Folder</Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent>
            {folders.length === 0 ? (
              <div className="text-center py-8">
                <FolderPlus className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
                <div className="text-sm font-medium mb-1">No folders yet</div>
                <div className="text-xs text-muted-foreground mb-3">Create folders to organize your documents (Warranty Cards, Employee Data, Past Orders, etc.)</div>
                <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setShowFolderDialog(true)}>
                  <FolderPlus className="w-4 h-4 mr-1" /> Create Your First Folder
                </Button>
              </div>
            ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {folders.map((folder) => (
                <div key={folder.id} className="group relative">
                  <button onClick={() => setActiveFolderId(folder.id)}
                    className="w-full flex items-start gap-3 p-3 rounded-lg border hover:border-brand/40 hover:bg-brand/5 transition-colors text-left">
                    <div className="flex items-center justify-center w-10 h-10 rounded-lg shrink-0" style={{ backgroundColor: folder.color + "20", color: folder.color }}>
                      <Folder className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-sm truncate">{folder.name}</div>
                      <div className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{folder.description || "No description"}</div>
                      <div className="text-[10px] text-muted-foreground mt-1">{folder._count.documents} documents</div>
                    </div>
                  </button>
                  <button onClick={() => handleDeleteFolder(folder.id, folder.name)}
                    className="absolute top-2 right-2 p-1 rounded hover:bg-red-50 text-red-500 opacity-0 group-hover:opacity-100 transition-opacity">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Upload area */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {activeFolder ? `Upload to "${activeFolder.name}"` : "Upload Document"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <label className="cursor-pointer block">
            <div className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border hover:border-brand/40 hover:bg-brand/5 rounded-lg p-8 transition-colors">
              {uploading ? <Loader2 className="w-8 h-8 animate-spin text-brand" /> : <Upload className="w-8 h-8 text-muted-foreground" />}
              <div className="text-sm font-medium">{uploading ? "Uploading & indexing…" : "Click to upload or drag & drop"}</div>
              <div className="text-xs text-muted-foreground">PDF, DOCX, XLSX, CSV, TXT · max 25 MB</div>
              {activeFolder && <div className="text-[11px] text-brand">Will be uploaded to: {activeFolder.name}</div>}
            </div>
            <input ref={fileRef} type="file" className="hidden" accept=".pdf,.docx,.xlsx,.csv,.txt" onChange={handleUpload} disabled={uploading} />
          </label>
          <div className="mt-3 p-3 rounded-lg bg-secondary/50 text-xs text-muted-foreground">
            <strong>How it works:</strong> Documents are extracted, chunked, and indexed with BM25+cosine hybrid retrieval. Your AI can answer questions from these documents. Use folders to organize by category (warranty, employee data, past orders, etc.).
          </div>
        </CardContent>
      </Card>

      {/* Documents list */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">
              {activeFolder ? `Documents in "${activeFolder.name}" (${filtered.length})` : `Unorganized Documents (${filtered.length})`}
            </CardTitle>
            <div className="relative w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input placeholder="Search documents…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9 h-8 text-sm" />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-10">
              <FileText className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
              <div className="text-sm text-muted-foreground">{filtered.length === 0 ? "No documents here. Upload your first one above." : "No documents match your search."}</div>
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((doc) => (
                <div key={doc.id} className="flex items-center gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors">
                  <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-secondary">
                    <File className="w-5 h-5 text-muted-foreground" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{doc.originalName}</div>
                    <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                      <span className="uppercase">{doc.fileType}</span>
                      <span>·</span>
                      <span>{doc.chunkCount} chunks</span>
                      <span>·</span>
                      <span>{doc.pageCount} pages</span>
                      <span>·</span>
                      <span>{new Date(doc.createdAt).toLocaleDateString()}</span>
                      {doc.folder && (
                        <>
                          <span>·</span>
                          <span className="flex items-center gap-0.5" style={{ color: doc.folder.color }}>
                            <Folder className="w-3 h-3" /> {doc.folder.name}
                          </span>
                        </>
                      )}
                    </div>
                    {doc.errorMessage && <div className="text-xs text-red-500 mt-1">{doc.errorMessage}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {doc.status === "active" && <Badge className="bg-green-100 text-green-700 hover:bg-green-100"><CheckCircle2 className="w-3 h-3 mr-1" />Active</Badge>}
                    {doc.status === "processing" && <Badge variant="secondary"><Loader2 className="w-3 h-3 mr-1 animate-spin" />Processing</Badge>}
                    {doc.status === "error" && <Badge variant="destructive"><AlertCircle className="w-3 h-3 mr-1" />Error</Badge>}
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(doc.id, doc.originalName)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Shared small components ──────────────────────────────────────────────────

function SourceBadge({ source }: { source: string }) {
  if (source === "manual") {
    return (
      <Badge variant="outline" className="text-[10px] text-foreground">
        <Pencil className="w-2.5 h-2.5 mr-0.5" /> Manual
      </Badge>
    )
  }
  if (source === "self_learning") {
    return (
      <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-300">
        <Sparkles className="w-2.5 h-2.5 mr-0.5" /> Self-Learned
      </Badge>
    )
  }
  if (source === "upload") {
    return (
      <Badge variant="outline" className="text-[10px] text-foreground">
        <Upload className="w-2.5 h-2.5 mr-0.5" /> Upload
      </Badge>
    )
  }
  return <Badge variant="outline" className="text-[10px]">{source}</Badge>
}

function StatusBadge({ status }: { status: string }) {
  if (status === "active") {
    return (
      <Badge className="text-[10px] bg-emerald-100 text-emerald-700 hover:bg-emerald-100">
        <Check className="w-2.5 h-2.5 mr-0.5" /> Active
      </Badge>
    )
  }
  if (status === "inactive") {
    return (
      <Badge variant="outline" className="text-[10px] text-muted-foreground">
        <Power className="w-2.5 h-2.5 mr-0.5" /> Disabled
      </Badge>
    )
  }
  if (status === "processing") {
    return (
      <Badge variant="secondary" className="text-[10px]">
        <Loader2 className="w-2.5 h-2.5 mr-0.5 animate-spin" /> Processing
      </Badge>
    )
  }
  if (status === "error") {
    return (
      <Badge variant="destructive" className="text-[10px]">
        <AlertCircle className="w-2.5 h-2.5 mr-0.5" /> Failed
      </Badge>
    )
  }
  return <Badge variant="outline" className="text-[10px]">{status}</Badge>
}

function ConfidenceBadge({ confidence }: { confidence: number }) {
  const pct = Math.round(confidence * 100)
  const color = pct >= 85 ? "text-emerald-700 bg-emerald-100 border-emerald-300"
    : pct >= 70 ? "text-amber-700 bg-amber-100 border-amber-300"
    : "text-muted-foreground bg-secondary"
  return (
    <Badge variant="outline" className={cn("text-[10px] font-medium", color)}>
      <Sparkles className="w-2.5 h-2.5 mr-0.5" /> {pct}% confidence
    </Badge>
  )
}
