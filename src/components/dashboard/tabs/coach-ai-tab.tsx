"use client"

// src/components/dashboard/tabs/coach-ai-tab.tsx
//
// Phase 3 — Coaching ERP AI Edge
// Sub-tabs: AI Paper Generation | AI Analysis | AI Doubt Chat
//
// Each sub-tab uses the shared `api` client (cookie-authenticated). All AI
// generation happens server-side via the LLM service. The UI shows loading
// spinners + results + approve/publish flows.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 UI tabs)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.4.1

import { useEffect, useState } from "react"
import {
  Sparkles, FileText, Loader2, CheckCircle2, Send, Eye, AlertCircle,
  MessageSquare, Bot, User, ArrowUpCircle,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
  DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

const SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology", "English", "GK"]
const PAPER_STATUSES = ["generated", "approved", "published", "draft"]
const DOUBT_STATUSES = ["asked", "ai_answered", "faculty_assigned", "faculty_replied", "resolved", "escalated"]

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700",
  generated: "bg-blue-100 text-blue-700",
  approved: "bg-amber-100 text-amber-700",
  published: "bg-emerald-100 text-emerald-700",
  asked: "bg-gray-100 text-gray-700",
  ai_answered: "bg-emerald-100 text-emerald-700",
  faculty_assigned: "bg-amber-100 text-amber-700",
  faculty_replied: "bg-blue-100 text-blue-700",
  resolved: "bg-emerald-100 text-emerald-700",
  escalated: "bg-red-100 text-red-700",
}

const DEFAULT_SYLLABUS = `[{"chapter":"Mechanics","topics":["Laws of Motion","Energy","Momentum"],"weightagePercent":30},{"chapter":"Optics","topics":["Reflection","Refraction"],"weightagePercent":25},{"chapter":"Thermodynamics","topics":["Laws of Thermo","Cycles"],"weightagePercent":25},{"chapter":"Modern Physics","topics":["Photoelectric","Bohr Model"],"weightagePercent":20}]`

// ─── RecommendedDpps — parse weakTopicsJson + render weak topics + DPP recommendations ──
function RecommendedDpps({ weakTopicsJson }: { weakTopicsJson: string | null | undefined }) {
  let weakTopics: any[] = []
  if (weakTopicsJson) {
    try {
      const parsed = JSON.parse(weakTopicsJson)
      if (Array.isArray(parsed)) weakTopics = parsed
    } catch {
      weakTopics = []
    }
  }
  if (!weakTopics || weakTopics.length === 0) {
    return <div className="text-xs italic text-muted-foreground">No weak topics detected</div>
  }
  return (
    <div className="space-y-1">
      {weakTopics.map((w: any, idx: number) => {
        const dppIds: any[] = Array.isArray(w?.dppIds) ? w.dppIds : []
        return (
          <div key={idx} className="text-xs italic text-muted-foreground">
            Weak topic: {w?.subject || "—"}/{w?.topic || "—"} — Recommended DPPs: {dppIds.length > 0 ? dppIds.join(", ") : "none"}
          </div>
        )
      })}
    </div>
  )
}

export function CoachAiTab({ me }: { me: any }) {
  return (
    <Tabs defaultValue="ai-paper" className="w-full">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="ai-paper"><FileText className="w-4 h-4 mr-2" /> AI Paper Generation</TabsTrigger>
        <TabsTrigger value="ai-analysis"><Sparkles className="w-4 h-4 mr-2" /> AI Analysis</TabsTrigger>
        <TabsTrigger value="ai-doubt"><MessageSquare className="w-4 h-4 mr-2" /> AI Doubt Chat</TabsTrigger>
      </TabsList>
      <TabsContent value="ai-paper" className="mt-4"><AiPaperPanel /></TabsContent>
      <TabsContent value="ai-analysis" className="mt-4"><AiAnalysisPanel /></TabsContent>
      <TabsContent value="ai-doubt" className="mt-4"><AiDoubtPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Batches hook (shared) ─────────────────────────────────────────────────
function useBatches() {
  const [batches, setBatches] = useState<any[]>([])
  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])
  return batches
}

// ─── AI Paper Generation ────────────────────────────────────────────────────
function AiPaperPanel() {
  const batches = useBatches()
  const [form, setForm] = useState({
    batchId: "", subject: "Physics", examName: "",
    syllabusJson: DEFAULT_SYLLABUS,
    easyPct: 30, mediumPct: 50, hardPct: 20,
    mcqPct: 70, subjectivePct: 20, numericalPct: 10,
    totalMarks: 100, durationMinutes: 180, questionCount: 30,
  })
  const [generating, setGenerating] = useState(false)
  const [papers, setPapers] = useState<any[]>([])
  const [selectedPaper, setSelectedPaper] = useState<any | null>(null)

  const load = () => {
    api.get<{ rows: any[] }>("/api/v1/coaching/ai-papers?limit=50").then((r) => setPapers(r.rows || [])).catch(() => {})
  }
  useEffect(() => { load() }, [])

  const handleGenerate = async () => {
    if (!form.batchId) return toast.error("Select a batch first")
    if (!form.examName) return toast.error("Enter exam name")
    let syllabus
    try {
      syllabus = JSON.parse(form.syllabusJson)
    } catch {
      return toast.error("Syllabus JSON is invalid")
    }
    setGenerating(true)
    try {
      const r = await api.post<{ paperId: string }>("/api/v1/coaching/ai-papers/generate", {
        batchId: form.batchId,
        subject: form.subject,
        examName: form.examName,
        syllabusJson: syllabus,
        difficultyDistribution: { easy: Number(form.easyPct), medium: Number(form.mediumPct), hard: Number(form.hardPct) },
        questionTypeDistribution: { mcq: Number(form.mcqPct), subjective: Number(form.subjectivePct), numerical: Number(form.numericalPct) },
        totalMarks: Number(form.totalMarks),
        durationMinutes: Number(form.durationMinutes),
        questionCount: Number(form.questionCount),
      })
      toast.success(`AI paper generated (id: ${r.paperId})`)
      load()
    } catch (e: any) {
      toast.error(e.message || "Failed to generate")
    } finally {
      setGenerating(false)
    }
  }

  const handleApprove = async (p: any) => {
    try {
      await api.post(`/api/v1/coaching/ai-papers/${p.id}/approve`, { userId: me?.user?.id })
      toast.success("Paper approved")
      load()
      if (selectedPaper?.id === p.id) {
        const detail = await api.get<any>(`/api/v1/coaching/ai-papers/${p.id}`)
        setSelectedPaper(detail)
      }
    } catch (e: any) { toast.error(e.message) }
  }

  const handlePublish = async (p: any) => {
    try {
      const r = await api.post<{ examId: string }>(`/api/v1/coaching/ai-papers/${p.id}/publish`, {})
      toast.success(`Paper published as exam (id: ${r.examId})`)
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const openDetail = async (p: any) => {
    try {
      const detail = await api.get<any>(`/api/v1/coaching/ai-papers/${p.id}`)
      setSelectedPaper(detail)
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Sparkles className="w-5 h-5" /> Generate AI Exam Paper</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label>Batch</Label>
              <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
                <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                <SelectContent>
                  {batches.map((b) => (<SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Subject</Label>
              <Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SUBJECTS.map((s) => (<SelectItem key={s} value={s}>{s}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Exam Name</Label>
              <Input value={form.examName} onChange={(e) => setForm({ ...form, examName: e.target.value })} placeholder="Mock Test 4 - Physics" />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Syllabus JSON</Label>
            <Textarea rows={5} value={form.syllabusJson} onChange={(e) => setForm({ ...form, syllabusJson: e.target.value })} className="font-mono text-xs" />
            <p className="text-xs text-muted-foreground">Format: [{`{chapter, topics[], weightagePercent}`}]</p>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
            <div className="space-y-2">
              <Label>Easy %</Label>
              <Input type="number" value={form.easyPct} onChange={(e) => setForm({ ...form, easyPct: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>Medium %</Label>
              <Input type="number" value={form.mediumPct} onChange={(e) => setForm({ ...form, mediumPct: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>Hard %</Label>
              <Input type="number" value={form.hardPct} onChange={(e) => setForm({ ...form, hardPct: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>MCQ %</Label>
              <Input type="number" value={form.mcqPct} onChange={(e) => setForm({ ...form, mcqPct: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>Subjective %</Label>
              <Input type="number" value={form.subjectivePct} onChange={(e) => setForm({ ...form, subjectivePct: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>Numerical %</Label>
              <Input type="number" value={form.numericalPct} onChange={(e) => setForm({ ...form, numericalPct: Number(e.target.value) })} />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label>Question Count</Label>
              <Input type="number" value={form.questionCount} onChange={(e) => setForm({ ...form, questionCount: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>Total Marks</Label>
              <Input type="number" value={form.totalMarks} onChange={(e) => setForm({ ...form, totalMarks: Number(e.target.value) })} />
            </div>
            <div className="space-y-2">
              <Label>Duration (min)</Label>
              <Input type="number" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })} />
            </div>
          </div>

          <Button onClick={handleGenerate} disabled={generating}>
            {generating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
            {generating ? "Generating…" : "Generate AI Paper"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Generated Papers ({papers.length})</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {papers.map((p) => (
            <Card key={p.id} className="p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-semibold">{p.examName}</div>
                  <div className="text-xs text-muted-foreground">{p.subject} · {p.questionCount} Q · {p.totalMarks} marks</div>
                  <div className="text-xs text-muted-foreground mt-1">LLM tokens: {p.llmTokenCount} · ₹{p.llmCostInr}</div>
                </div>
                <Badge className={STATUS_COLORS[p.status] || "bg-gray-100"}>{p.status}</Badge>
              </div>
              <div className="flex gap-2 mt-3">
                <Button size="sm" variant="outline" onClick={() => openDetail(p)}><Eye className="w-4 h-4 mr-1" /> View</Button>
                {p.status === "generated" && (
                  <Button size="sm" onClick={() => handleApprove(p)}><CheckCircle2 className="w-4 h-4 mr-1" /> Approve</Button>
                )}
                {p.status === "approved" && (
                  <Button size="sm" onClick={() => handlePublish(p)}><Send className="w-4 h-4 mr-1" /> Publish</Button>
                )}
              </div>
            </Card>
          ))}
          {papers.length === 0 && <p className="text-sm text-muted-foreground">No papers yet — generate one above.</p>}
        </div>
      </div>

      <Dialog open={!!selectedPaper} onOpenChange={(o) => !o && setSelectedPaper(null)}>
        <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selectedPaper?.examName}</DialogTitle>
            <DialogDescription>{selectedPaper?.subject} · {selectedPaper?.questionCount} questions · {selectedPaper?.totalMarks} marks</DialogDescription>
          </DialogHeader>
          {selectedPaper && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">Status: {selectedPaper.status}</Badge>
                <Badge variant="outline">LLM model: {selectedPaper.llmModelUsed}</Badge>
                <Badge variant="outline">Tokens: {selectedPaper.llmTokenCount}</Badge>
                <Badge variant="outline">Cost: ₹{selectedPaper.llmCostInr}</Badge>
              </div>
              <div>
                <h4 className="text-sm font-semibold mb-2">Generated Questions</h4>
                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {(selectedPaper.generatedQuestionsParsed || []).map((q: any, i: number) => (
                    <Card key={q.questionId || i} className="p-3">
                      <div className="flex items-start justify-between">
                        <div className="font-medium text-sm">Q{i + 1}. {q.questionText}</div>
                        <div className="flex gap-1 ml-2">
                          <Badge variant="outline" className="text-xs">{q.difficulty}</Badge>
                          <Badge variant="outline" className="text-xs">{q.marks}m</Badge>
                        </div>
                      </div>
                      {q.optionsJson && (
                        <ul className="mt-2 text-xs text-muted-foreground list-disc pl-5">
                          {q.optionsJson.map((o: any) => (<li key={o.key}><b>{o.key}.</b> {o.text}</li>))}
                        </ul>
                      )}
                      {q.correctAnswerJson && (
                        <div className="mt-2 text-xs"><b>Answer:</b> {JSON.stringify(q.correctAnswerJson)}</div>
                      )}
                      {q.solutionText && <div className="mt-1 text-xs text-muted-foreground"><b>Solution:</b> {q.solutionText}</div>}
                    </Card>
                  ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── AI Analysis ─────────────────────────────────────────────────────────────
function AiAnalysisPanel() {
  const [students, setStudents] = useState<any[]>([])
  const [selectedStudent, setSelectedStudent] = useState<string>("")
  const [analyses, setAnalyses] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [examId, setExamId] = useState("")

  useEffect(() => {
    api.get<{ rows: any[] }>("/api/v1/coaching/students?limit=200").then((r) => setStudents(r.rows || [])).catch(() => {})
  }, [])

  const loadAnalyses = (studentId: string) => {
    if (!studentId) return
    setLoading(true)
    api.get<{ rows: any[] }>(`/api/v1/coaching/ai-analysis?studentId=${studentId}&limit=20`).then((r) => setAnalyses(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { if (selectedStudent) loadAnalyses(selectedStudent) }, [selectedStudent])

  const handleGeneratePerExam = async () => {
    if (!selectedStudent) return toast.error("Select a student")
    if (!examId) return toast.error("Enter exam ID")
    setGenerating(true)
    try {
      const r = await api.post<{ analysisId: string }>("/api/v1/coaching/ai-analysis/generate", { studentId: selectedStudent, examId })
      toast.success(`Analysis generated (id: ${r.analysisId})`)
      loadAnalyses(selectedStudent)
    } catch (e: any) { toast.error(e.message) } finally { setGenerating(false) }
  }

  const handleGenerateWeekly = async () => {
    if (!selectedStudent) return toast.error("Select a student")
    setGenerating(true)
    try {
      const r = await api.post<{ analysisId: string }>("/api/v1/coaching/ai-analysis/generate", { studentId: selectedStudent, weekStart: new Date().toISOString() })
      toast.success(`Weekly analysis generated (id: ${r.analysisId})`)
      loadAnalyses(selectedStudent)
    } catch (e: any) { toast.error(e.message) } finally { setGenerating(false) }
  }

  const handleSendToParent = async (a: any) => {
    try {
      const r = await api.post<{ success: boolean; dev: boolean }>(`/api/v1/coaching/ai-analysis/${a.id}/send-to-parent`, {})
      toast.success(r.dev ? "Dev mode: WhatsApp stubbed" : "Narrative sent to parent")
      loadAnalyses(selectedStudent)
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Sparkles className="w-5 h-5" /> AI Performance Analysis</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label>Student</Label>
              <Select value={selectedStudent} onValueChange={setSelectedStudent}>
                <SelectTrigger><SelectValue placeholder="Select student" /></SelectTrigger>
                <SelectContent>
                  {students.map((s) => (<SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Exam ID (optional — for per-exam analysis)</Label>
              <Input value={examId} onChange={(e) => setExamId(e.target.value)} placeholder="cuid…" />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={handleGeneratePerExam} disabled={generating}>
                {generating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
                Per-Exam
              </Button>
              <Button variant="outline" onClick={handleGenerateWeekly} disabled={generating}>Weekly</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {loading && <div className="flex items-center justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}

      {!loading && analyses.length === 0 && selectedStudent && (
        <p className="text-sm text-muted-foreground">No analyses yet — generate one above.</p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {analyses.slice(0, 4).map((a) => (
          <Card key={a.id} className="p-4">
            <div className="flex items-start justify-between">
              <div>
                <Badge variant="outline" className="mb-1">{a.analysisType}</Badge>
                <div className="text-xs text-muted-foreground">Generated: {new Date(a.generatedAt).toLocaleString()}</div>
                {a.exam && <div className="text-xs text-muted-foreground">Exam: {a.exam.name}</div>}
              </div>
              {a.sentToParentAt
                ? <Badge className="bg-emerald-100 text-emerald-700">Sent to parent</Badge>
                : <Button size="sm" variant="outline" onClick={() => handleSendToParent(a)}><Send className="w-4 h-4 mr-1" /> Send to Parent</Button>}
            </div>
            <div className="mt-3 space-y-2">
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">Subject-wise Scores</h4>
                <div className="text-sm">{Object.entries(a.subjectWiseScoreParsed || {}).map(([k, v]: any) => `${k}: ${v}`).join(", ") || "N/A"}</div>
              </div>
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">Parent Narrative</h4>
                <div className="text-sm italic">{a.parentNarrative || "N/A"}</div>
              </div>
              <div>
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">Recommended DPPs</h4>
                <RecommendedDpps weakTopicsJson={a.weakTopicsJson} />
              </div>
              {a.predictedRankNextMock != null && (
                <div className="text-xs"><b>Predicted next mock rank:</b> {a.predictedRankNextMock}</div>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

// ─── AI Doubt Chat ───────────────────────────────────────────────────────────
function AiDoubtPanel() {
  const [status, setStatus] = useState<string>("all")
  const [doubts, setDoubts] = useState<any[]>([])
  const [selectedDoubt, setSelectedDoubt] = useState<any | null>(null)
  const [loading, setLoading] = useState(true)
  const [answering, setAnswering] = useState(false)

  const load = () => {
    setLoading(true)
    const q = status === "all" ? "" : `?status=${status}`
    api.get<{ rows: any[] }>(`/api/v1/coaching/doubts${q}&limit=100`).then((r) => setDoubts(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [status])

  const openDoubt = async (d: any) => {
    try {
      const detail = await api.get<any>(`/api/v1/coaching/doubts/${d.id}`)
      setSelectedDoubt(detail)
    } catch (e: any) { toast.error(e.message) }
  }

  const handleAiAnswer = async () => {
    if (!selectedDoubt) return
    setAnswering(true)
    try {
      const r = await api.post<{ aiAnswer: string; aiConfidence: number; escalated: boolean }>(`/api/v1/coaching/doubts/${selectedDoubt.id}/ai-answer`, {})
      toast.success(r.escalated ? `AI answered (confidence ${r.aiConfidence}) — escalated to faculty` : `AI answered (confidence ${r.aiConfidence})`)
      openDoubt(selectedDoubt)
      load()
    } catch (e: any) { toast.error(e.message) } finally { setAnswering(false) }
  }

  const handleEscalate = async () => {
    if (!selectedDoubt) return
    try {
      await api.post(`/api/v1/coaching/doubts/${selectedDoubt.id}/escalate`, {})
      toast.success("Escalated to owner")
      openDoubt(selectedDoubt)
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><MessageSquare className="w-5 h-5" /> AI Doubt Chat</CardTitle></CardHeader>
        <CardContent>
          <div className="flex items-center gap-3">
            <Label>Filter by status:</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {DOUBT_STATUSES.map((s) => (<SelectItem key={s} value={s}>{s}</SelectItem>))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={load}>Refresh</Button>
          </div>
        </CardContent>
      </Card>

      {loading && <div className="flex items-center justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}

      {!loading && doubts.length === 0 && <p className="text-sm text-muted-foreground">No doubts found.</p>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1 space-y-2 max-h-[600px] overflow-y-auto">
          {doubts.map((d) => (
            <Card key={d.id} className={`p-3 cursor-pointer hover:bg-muted/50 ${selectedDoubt?.id === d.id ? "border-primary" : ""}`} onClick={() => openDoubt(d)}>
              <div className="flex items-start justify-between">
                <div className="font-medium text-sm truncate">{d.subject}</div>
                <Badge className={`text-xs ${STATUS_COLORS[d.status] || ""}`}>{d.status}</Badge>
              </div>
              <div className="text-xs text-muted-foreground truncate mt-1">{d.question}</div>
              {d.student && <div className="text-xs text-muted-foreground mt-1">— {d.student.name}</div>}
            </Card>
          ))}
        </div>

        <div className="lg:col-span-2">
          {selectedDoubt ? (
            <Card className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <div className="font-semibold">{selectedDoubt.subject}</div>
                  <div className="text-xs text-muted-foreground">{new Date(selectedDoubt.askedAt).toLocaleString()} · {selectedDoubt.channel}</div>
                </div>
                <Badge className={STATUS_COLORS[selectedDoubt.status] || ""}>{selectedDoubt.status}</Badge>
              </div>

              <div className="space-y-4">
                <div className="flex gap-2">
                  <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center"><User className="w-4 h-4" /></div>
                  <div className="flex-1">
                    <div className="text-xs font-semibold mb-1">Question</div>
                    <div className="text-sm bg-muted/50 p-3 rounded-lg">{selectedDoubt.question}</div>
                  </div>
                </div>

                {selectedDoubt.aiAnswer && (
                  <div className="flex gap-2">
                    <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center"><Bot className="w-4 h-4" /></div>
                    <div className="flex-1">
                      <div className="text-xs font-semibold mb-1">AI Answer {selectedDoubt.aiConfidence != null && `(confidence: ${selectedDoubt.aiConfidence})`}</div>
                      <div className="text-sm bg-emerald-50 p-3 rounded-lg">{selectedDoubt.aiAnswer}</div>
                    </div>
                  </div>
                )}

                {selectedDoubt.facultyReply && (
                  <div className="flex gap-2">
                    <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center"><User className="w-4 h-4" /></div>
                    <div className="flex-1">
                      <div className="text-xs font-semibold mb-1">Faculty Reply</div>
                      <div className="text-sm bg-blue-50 p-3 rounded-lg">{selectedDoubt.facultyReply}</div>
                      <div className="text-xs text-muted-foreground mt-1">{selectedDoubt.facultyReplyAt && new Date(selectedDoubt.facultyReplyAt).toLocaleString()}</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-2 mt-4">
                {(selectedDoubt.status === "asked" || selectedDoubt.status === "faculty_assigned") && (
                  <Button size="sm" onClick={handleAiAnswer} disabled={answering}>
                    {answering ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Bot className="w-4 h-4 mr-1" />}
                    Generate AI Answer
                  </Button>
                )}
                {selectedDoubt.status !== "escalated" && (
                  <Button size="sm" variant="outline" onClick={handleEscalate}><ArrowUpCircle className="w-4 h-4 mr-1" /> Escalate</Button>
                )}
              </div>
            </Card>
          ) : (
            <Card className="p-8 text-center text-sm text-muted-foreground">
              <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
              Select a doubt to view conversation
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
