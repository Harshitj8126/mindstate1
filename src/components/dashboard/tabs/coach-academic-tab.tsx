"use client"

// src/components/dashboard/tabs/coach-academic-tab.tsx
//
// Phase 1 — Coaching ERP Academic Core
// Sub-tabs: Exams | Test Series | DPPs | Mock Tests | Questions
// Each sub-tab: list view + create dialog + detail dialog + delete button.

import { useEffect, useState } from "react"
import {
  BookOpen, FileText, FileCheck2, ClipboardList, ListChecks, Plus,
  Trash2, Eye, Pencil, Send, Loader2, Upload,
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
import { cn } from "@/lib/utils"

const SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology", "English", "GK"]
const QUESTION_TYPES = ["mcq_single", "mcq_multiple", "subjective", "numerical", "assertion_reason", "match_the_following"]
const DIFFICULTIES = ["easy", "medium", "hard"]
const EXAM_STATUSES = ["draft", "scheduled", "live", "completed", "results_published"]

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-gray-100 text-gray-700",
  scheduled: "bg-blue-100 text-blue-700",
  live: "bg-amber-100 text-amber-700",
  completed: "bg-emerald-100 text-emerald-700",
  results_published: "bg-green-100 text-green-700",
  active: "bg-green-100 text-green-700",
  archived: "bg-gray-100 text-gray-700",
  scheduled_dpp: "bg-blue-100 text-blue-700",
  graded: "bg-emerald-100 text-emerald-700",
}

export function CoachAcademicTab({ me }: { me: any }) {
  return (
    <Tabs defaultValue="exams" className="w-full">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="exams"><FileText className="w-4 h-4 mr-2" /> Exams</TabsTrigger>
        <TabsTrigger value="test-series"><ListChecks className="w-4 h-4 mr-2" /> Test Series</TabsTrigger>
        <TabsTrigger value="dpps"><ClipboardList className="w-4 h-4 mr-2" /> DPPs</TabsTrigger>
        <TabsTrigger value="mock-tests"><FileCheck2 className="w-4 h-4 mr-2" /> Mock Tests</TabsTrigger>
        <TabsTrigger value="questions"><BookOpen className="w-4 h-4 mr-2" /> Questions</TabsTrigger>
      </TabsList>
      <TabsContent value="exams" className="mt-4"><ExamsPanel /></TabsContent>
      <TabsContent value="test-series" className="mt-4"><TestSeriesPanel /></TabsContent>
      <TabsContent value="dpps" className="mt-4"><DppsPanel /></TabsContent>
      <TabsContent value="mock-tests" className="mt-4"><MockTestsPanel /></TabsContent>
      <TabsContent value="questions" className="mt-4"><QuestionsPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Batches hook (shared by all panels) ───────────────────────────────────
function useBatches() {
  const [batches, setBatches] = useState<any[]>([])
  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches)).catch(() => {})
  }, [])
  return batches
}

// ─── ExamsPanel ────────────────────────────────────────────────────────────
function ExamsPanel() {
  const batches = useBatches()
  const [exams, setExams] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [detail, setDetail] = useState<any | null>(null)

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/exams?limit=100").then((r) => setExams(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handlePublish = async (e: any) => {
    try {
      await api.post(`/api/v1/coaching/exams/${e.id}/publish`, {})
      toast.success(`Exam "${e.name}" published`)
      load()
    } catch (err: any) {
      toast.error(err.message)
    }
  }
  const handleRanking = async (e: any) => {
    try {
      const r = await api.post(`/api/v1/coaching/exams/${e.id}/generate-ranking`, {})
      toast.success(`Ranking generated — ${r.ranked || 0} attempts ranked`)
      load()
    } catch (err: any) {
      toast.error(err.message)
    }
  }
  const handleDelete = async (e: any) => {
    if (!confirm(`Delete exam "${e.name}"? Only draft exams can be deleted.`)) return
    try {
      await api.delete(`/api/v1/coaching/exams/${e.id}`)
      toast.success("Exam deleted")
      load()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">Total: {exams.length} exams</div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4 mr-2" /> Create Exam
        </Button>
      </div>
      {loading ? (
        <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : exams.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">
          <FileText className="w-10 h-10 mx-auto mb-2 opacity-50" />
          No exams yet. Click "Create Exam" to add one.
        </CardContent></Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[600px] overflow-y-auto pr-1">
          {exams.map((e) => (
            <Card key={e.id} className="hover:border-brand/40">
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-sm">{e.name}</div>
                  <Badge className={cn(STATUS_COLORS[e.status] || "bg-gray-100 text-gray-700", "text-[10px]")}>{e.status}</Badge>
                </div>
                <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                  <Badge variant="outline" className="text-[10px]">{e.subject}</Badge>
                  <Badge variant="outline" className="text-[10px]">{e.totalMarks} marks</Badge>
                  <Badge variant="outline" className="text-[10px]">{e.durationMinutes} min</Badge>
                </div>
                <div className="text-xs text-muted-foreground">
                  {new Date(e.examDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                </div>
                {e.batch && <div className="text-xs"><span className="text-muted-foreground">Batch:</span> {e.batch.name}</div>}
                <div className="flex items-center gap-1 pt-2 border-t">
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setDetail(e)}><Eye className="w-3 h-3" /></Button>
                  {e.status === "draft" && (
                    <>
                      <Button size="sm" variant="ghost" className="h-7" onClick={() => handlePublish(e)} title="Publish"><Send className="w-3 h-3" /></Button>
                      <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDelete(e)}><Trash2 className="w-3 h-3" /></Button>
                    </>
                  )}
                  {(e.status === "completed" || e.status === "results_published") && (
                    <Button size="sm" variant="ghost" className="h-7" onClick={() => handleRanking(e)} title="Generate Ranking"><ListChecks className="w-3 h-3" /></Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <ExamCreateDialog open={createOpen} onOpenChange={setCreateOpen} batches={batches} onSaved={() => { load(); setCreateOpen(false) }} />
      {detail && <ExamDetailDialog exam={detail} onClose={() => setDetail(null)} onRefresh={load} />}
    </div>
  )
}

function ExamCreateDialog({ open, onOpenChange, batches, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; batches: any[]; onSaved: () => void }) {
  const [form, setForm] = useState<any>({
    batchId: batches[0]?.id || "", name: "", subject: "Physics", examDate: "", totalMarks: 100, durationMinutes: 180,
    passPercentage: 35, negativeMarkPerWrong: 0, questionPaperJson: "[]", answerKeyJson: "",
  })
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (open && batches.length > 0 && !form.batchId) setForm((f: any) => ({ ...f, batchId: batches[0].id }))
  }, [open, batches])
  const handleSave = async () => {
    setSaving(true)
    try {
      let qp = form.questionPaperJson
      if (typeof qp === "string") {
        try { qp = JSON.parse(qp) } catch { toast.error("questionPaperJson must be valid JSON"); setSaving(false); return }
      }
      let ak = form.answerKeyJson
      if (ak && typeof ak === "string") {
        try { ak = JSON.parse(ak) } catch { toast.error("answerKeyJson must be valid JSON or empty"); setSaving(false); return }
      }
      await api.post("/api/v1/coaching/exams", {
        ...form,
        questionPaperJson: qp,
        answerKeyJson: ak || null,
      })
      toast.success("Exam created (draft status)")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create Exam</DialogTitle>
          <DialogDescription>Create a new exam. Starts in draft status. Publish when ready.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div><Label>Batch</Label><Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}><SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger><SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} ({b.course})</SelectItem>)}</SelectContent></Select></div>
            <div><Label>Subject</Label><Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div><Label>Exam name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Mock Test 4 - Physics" /></div>
          <div className="grid sm:grid-cols-4 gap-3">
            <div><Label>Exam date</Label><Input type="date" value={form.examDate} onChange={(e) => setForm({ ...form, examDate: e.target.value })} /></div>
            <div><Label>Total marks</Label><Input type="number" value={form.totalMarks} onChange={(e) => setForm({ ...form, totalMarks: +e.target.value })} /></div>
            <div><Label>Duration (min)</Label><Input type="number" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: +e.target.value })} /></div>
            <div><Label>Pass %</Label><Input type="number" value={form.passPercentage} onChange={(e) => setForm({ ...form, passPercentage: +e.target.value })} /></div>
          </div>
          <div><Label>Negative mark / wrong</Label><Input type="number" step="0.25" value={form.negativeMarkPerWrong} onChange={(e) => setForm({ ...form, negativeMarkPerWrong: +e.target.value })} /></div>
          <div><Label>Question paper JSON</Label><Textarea rows={4} value={form.questionPaperJson} onChange={(e) => setForm({ ...form, questionPaperJson: e.target.value })} placeholder='[{"questionId":"q1","marks":4,"negativeMarks":1}]' /></div>
          <div><Label>Answer key JSON (optional)</Label><Textarea rows={3} value={form.answerKeyJson} onChange={(e) => setForm({ ...form, answerKeyJson: e.target.value })} placeholder='{"q1":"A"}' /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Create draft</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ExamDetailDialog({ exam, onClose, onRefresh }: { exam: any; onClose: () => void; onRefresh: () => void }) {
  const [full, setFull] = useState<any>(null)
  useEffect(() => {
    api.get<{ exam: any }>(`/api/v1/coaching/exams/${exam.id}`).then((r) => setFull(r.exam)).catch(() => {})
  }, [exam.id])
  return (
    <Dialog open={!!exam} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{exam.name}</DialogTitle><DialogDescription>{exam.subject} · {new Date(exam.examDate).toLocaleDateString("en-IN")}</DialogDescription></DialogHeader>
        {full ? (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-muted-foreground">Total marks:</span> <b>{full.totalMarks}</b></div>
              <div><span className="text-muted-foreground">Duration:</span> <b>{full.durationMinutes} min</b></div>
              <div><span className="text-muted-foreground">Pass %:</span> <b>{full.passPercentage}%</b></div>
              <div><span className="text-muted-foreground">Status:</span> <Badge className={cn(STATUS_COLORS[full.status] || "bg-gray-100 text-gray-700", "text-[10px]")}>{full.status}</Badge></div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-1">Question paper ({full.questionPaperParsed?.length || 0} questions)</div>
              <div className="max-h-48 overflow-y-auto p-2 bg-secondary/30 rounded text-xs">
                <pre>{JSON.stringify(full.questionPaperParsed, null, 2)}</pre>
              </div>
            </div>
            {full.answerKeyParsed && (
              <div>
                <div className="text-xs text-muted-foreground mb-1">Answer key</div>
                <div className="max-h-32 overflow-y-auto p-2 bg-secondary/30 rounded text-xs">
                  <pre>{JSON.stringify(full.answerKeyParsed, null, 2)}</pre>
                </div>
              </div>
            )}
            {full.batch && <div><span className="text-muted-foreground">Batch:</span> {full.batch.name} ({full.batch.course})</div>}
            {full.testSeries && <div><span className="text-muted-foreground">Test series:</span> {full.testSeries.name}</div>}
            {full.mockTest && <div className="text-xs"><Badge variant="outline">Mock test</Badge> pattern={full.mockTest.simulatedExamPattern || "n/a"}</div>}
          </div>
        ) : (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin" /></div>
        )}
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── TestSeriesPanel ──────────────────────────────────────────────────────
function TestSeriesPanel() {
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ name: "", courseName: "JEE Main", totalExams: 30, price: 0, startDate: "", endDate: "" })

  const load = () => { setLoading(true); api.get<{ rows: any[] }>("/api/v1/coaching/test-series?limit=100").then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false)) }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    try {
      await api.post("/api/v1/coaching/test-series", form)
      toast.success("Test series created")
      setCreateOpen(false)
      load()
    } catch (err: any) { toast.error(err.message) }
  }
  const handleDelete = async (r: any) => {
    if (!confirm(`Delete test series "${r.name}"?`)) return
    try { await api.delete(`/api/v1/coaching/test-series/${r.id}`); toast.success("Deleted"); load() } catch (err: any) { toast.error(err.message) }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">Total: {rows.length} test series</div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Create Test Series</Button>
      </div>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rows.map((r) => (
            <Card key={r.id}><CardContent className="p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div className="font-medium text-sm">{r.name}</div>
                <Badge className={cn(STATUS_COLORS[r.status] || "bg-gray-100 text-gray-700", "text-[10px]")}>{r.status}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">{r.courseName} · {r.totalExams} exams planned</div>
              <div className="text-xs">{new Date(r.startDate).toLocaleDateString()} → {new Date(r.endDate).toLocaleDateString()}</div>
              {r.price > 0 && <div className="text-xs"><span className="text-muted-foreground">Price:</span> ₹{r.price}</div>}
              <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDelete(r)}><Trash2 className="w-3 h-3" /></Button>
            </CardContent></Card>
          ))}
        </div>
      )}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create Test Series</DialogTitle><DialogDescription>A test series groups multiple exams under one enrollment.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="JEE Main 2026 Mock Test Series" /></div>
            <div><Label>Course name</Label><Input value={form.courseName} onChange={(e) => setForm({ ...form, courseName: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Total exams</Label><Input type="number" value={form.totalExams} onChange={(e) => setForm({ ...form, totalExams: +e.target.value })} /></div>
              <div><Label>Price (₹)</Label><Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: +e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Start date</Label><Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></div>
              <div><Label>End date</Label><Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></div>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleSave}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── DppsPanel ────────────────────────────────────────────────────────────
function DppsPanel() {
  const batches = useBatches()
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ batchId: "", subject: "Physics", topic: "", name: "", scheduledDate: "", submissionDeadline: "", durationMinutes: 30, questionsJson: "[]" })

  const load = () => { setLoading(true); api.get<{ rows: any[] }>("/api/v1/coaching/dpps?limit=100").then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false)) }
  useEffect(() => { load() }, [])
  useEffect(() => { if (open && batches.length > 0 && !form.batchId) setForm((f: any) => ({ ...f, batchId: batches[0].id })) }, [open, batches])

  const handleSave = async () => {
    try {
      let qp = form.questionsJson
      if (typeof qp === "string") { try { qp = JSON.parse(qp) } catch { toast.error("questionsJson must be valid JSON"); return } }
      await api.post("/api/v1/coaching/dpps", { ...form, questionsJson: qp })
      toast.success("DPP created")
      setCreateOpen(false)
      load()
    } catch (err: any) { toast.error(err.message) }
  }
  const handleDelete = async (r: any) => {
    if (!confirm(`Delete DPP "${r.name}"?`)) return
    try { await api.delete(`/api/v1/coaching/dpps/${r.id}`); toast.success("Deleted"); load() } catch (err: any) { toast.error(err.message) }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">Total: {rows.length} DPPs</div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Create DPP</Button>
      </div>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rows.map((r) => (
            <Card key={r.id}><CardContent className="p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div className="font-medium text-sm">{r.name}</div>
                <Badge className={cn(STATUS_COLORS[r.status] || "bg-gray-100 text-gray-700", "text-[10px]")}>{r.status}</Badge>
              </div>
              <div className="text-xs"><Badge variant="outline" className="text-[10px]">{r.subject}</Badge> · {r.topic}</div>
              <div className="text-xs text-muted-foreground">Duration: {r.durationMinutes} min</div>
              {r.batch && <div className="text-xs"><span className="text-muted-foreground">Batch:</span> {r.batch.name}</div>}
              <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDelete(r)}><Trash2 className="w-3 h-3" /></Button>
            </CardContent></Card>
          ))}
        </div>
      )}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Create DPP (Daily Practice Problem)</DialogTitle><DialogDescription>A short quiz assigned to a batch.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div><Label>Batch</Label><Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}><SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger><SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Subject</Label><Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
              <div><Label>Topic</Label><Input value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} placeholder="Calculus - Limits" /></div>
            </div>
            <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="DPP #14 - Calculus - Limits" /></div>
            <div className="grid grid-cols-3 gap-3">
              <div><Label>Scheduled date</Label><Input type="date" value={form.scheduledDate} onChange={(e) => setForm({ ...form, scheduledDate: e.target.value })} /></div>
              <div><Label>Submission deadline</Label><Input type="datetime-local" value={form.submissionDeadline} onChange={(e) => setForm({ ...form, submissionDeadline: e.target.value })} /></div>
              <div><Label>Duration (min)</Label><Input type="number" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: +e.target.value })} /></div>
            </div>
            <div><Label>Questions JSON</Label><Textarea rows={3} value={form.questionsJson} onChange={(e) => setForm({ ...form, questionsJson: e.target.value })} placeholder='[{"questionId":"q1","marks":4}]' /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleSave}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── MockTestsPanel ───────────────────────────────────────────────────────
function MockTestsPanel() {
  const batches = useBatches()
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ batchId: "", name: "", subject: "Physics", examDate: "", totalMarks: 300, durationMinutes: 180, questionPaperJson: "[]", isFullSyllabus: true, simulatedExamPattern: "JEE_MAIN" })

  const load = () => { setLoading(true); api.get<{ rows: any[] }>("/api/v1/coaching/mock-tests?limit=100").then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false)) }
  useEffect(() => { load() }, [])
  useEffect(() => { if (open && batches.length > 0 && !form.batchId) setForm((f: any) => ({ ...f, batchId: batches[0].id })) }, [open, batches])

  const handleSave = async () => {
    try {
      let qp = form.questionPaperJson
      if (typeof qp === "string") { try { qp = JSON.parse(qp) } catch { toast.error("questionPaperJson must be valid JSON"); return } }
      await api.post("/api/v1/coaching/mock-tests", { ...form, questionPaperJson: qp })
      toast.success("Mock test created")
      setCreateOpen(false)
      load()
    } catch (err: any) { toast.error(err.message) }
  }
  const handleRanks = async (m: any) => {
    try { const r = await api.post(`/api/v1/coaching/leaderboard/refresh`, {}); toast.success(`Ranks generated: ${r.ranked || 0}`); load() } catch (err: any) { toast.error(err.message) }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">Total: {rows.length} mock tests</div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Create Mock Test</Button>
      </div>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rows.map((m: any) => (
            <Card key={m.id}><CardContent className="p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div className="font-medium text-sm">{m.exam?.name}</div>
                <Badge className={cn(STATUS_COLORS[m.exam?.status] || "bg-gray-100 text-gray-700", "text-[10px]")}>{m.exam?.status}</Badge>
              </div>
              <div className="text-xs">{m.simulatedExamPattern || "Pattern"} · {m.isFullSyllabus ? "Full syllabus" : "Chapter-wise"}</div>
              {m.exam && <div className="text-xs text-muted-foreground">{new Date(m.exam.examDate).toLocaleDateString()} · {m.exam.totalMarks} marks</div>}
              <Button size="sm" variant="ghost" className="h-7" onClick={() => handleRanks(m)}><ListChecks className="w-3 h-3 mr-1" />Generate ranks</Button>
            </CardContent></Card>
          ))}
        </div>
      )}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>Create Mock Test</DialogTitle><DialogDescription>A mock test creates a CoachExam + a CoachMockTest wrapper row.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div><Label>Batch</Label><Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}><SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger><SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent></Select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Full Syllabus Mock Test 1" /></div>
              <div><Label>Subject</Label><Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div><Label>Exam date</Label><Input type="date" value={form.examDate} onChange={(e) => setForm({ ...form, examDate: e.target.value })} /></div>
              <div><Label>Total marks</Label><Input type="number" value={form.totalMarks} onChange={(e) => setForm({ ...form, totalMarks: +e.target.value })} /></div>
              <div><Label>Duration (min)</Label><Input type="number" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: +e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Pattern</Label><Select value={form.simulatedExamPattern} onValueChange={(v) => setForm({ ...form, simulatedExamPattern: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["JEE_MAIN", "JEE_ADVANCED", "NEET", "CET"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select></div>
              <div className="flex items-end gap-2"><input type="checkbox" id="fs" checked={form.isFullSyllabus} onChange={(e) => setForm({ ...form, isFullSyllabus: e.target.checked })} /><Label htmlFor="fs">Full syllabus</Label></div>
            </div>
            <div><Label>Question paper JSON</Label><Textarea rows={4} value={form.questionPaperJson} onChange={(e) => setForm({ ...form, questionPaperJson: e.target.value })} placeholder='[{"questionId":"q1","marks":4,"negativeMarks":1}]' /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleSave}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── QuestionsPanel ──────────────────────────────────────────────────────
function QuestionsPanel() {
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [form, setForm] = useState<any>({ subject: "Physics", topic: "", difficulty: "medium", questionType: "mcq_single", questionText: "", optionsJson: '[]', correctAnswerJson: "", marks: 4, negativeMarks: 0, aiGenerated: false })
  const [filters, setFilters] = useState<any>({ subject: "", difficulty: "", aiGenerated: "" })

  const load = () => {
    setLoading(true)
    const qs = new URLSearchParams()
    if (filters.subject && filters.subject !== "all") qs.set("subject", filters.subject)
    if (filters.difficulty && filters.difficulty !== "all") qs.set("difficulty", filters.difficulty)
    if (filters.aiGenerated && filters.aiGenerated !== "all") qs.set("aiGenerated", filters.aiGenerated)
    api.get<{ rows: any[] }>(`/api/v1/coaching/questions?${qs.toString()}&limit=100`).then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [filters])

  const handleSave = async () => {
    try {
      let opts = form.optionsJson
      if (typeof opts === "string") { try { opts = JSON.parse(opts) } catch { toast.error("optionsJson must be valid JSON or []"); return } }
      let ans = form.correctAnswerJson
      if (ans && typeof ans === "string") { try { ans = JSON.parse(ans) } catch { toast.error("correctAnswerJson must be valid JSON or empty"); return } }
      await api.post("/api/v1/coaching/questions", { ...form, optionsJson: opts, correctAnswerJson: ans || null })
      toast.success("Question created")
      setCreateOpen(false)
      load()
    } catch (err: any) { toast.error(err.message) }
  }
  const handleDelete = async (q: any) => {
    if (!confirm(`Delete question "${q.questionText.slice(0, 40)}…"?`)) return
    try { await api.delete(`/api/v1/coaching/questions/${q.id}`); toast.success("Deleted"); load() } catch (err: any) { toast.error(err.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-2 flex-wrap">
          <Select value={filters.subject || "all"} onValueChange={(v) => setFilters({ ...filters, subject: v === "all" ? "" : v })}>
            <SelectTrigger className="w-32"><SelectValue placeholder="All subjects" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All subjects</SelectItem>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={filters.difficulty || "all"} onValueChange={(v) => setFilters({ ...filters, difficulty: v === "all" ? "" : v })}>
            <SelectTrigger className="w-32"><SelectValue placeholder="All difficulties" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All</SelectItem>{DIFFICULTIES.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={filters.aiGenerated || "all"} onValueChange={(v) => setFilters({ ...filters, aiGenerated: v === "all" ? "" : v })}>
            <SelectTrigger className="w-36"><SelectValue placeholder="Source" /></SelectTrigger>
            <SelectContent><SelectItem value="all">All sources</SelectItem><SelectItem value="true">AI-generated</SelectItem><SelectItem value="false">Human-authored</SelectItem></SelectContent>
          </Select>
          <div className="text-sm text-muted-foreground">{rows.length} questions</div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="w-4 h-4 mr-2" /> Bulk import</Button>
          <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Create question</Button>
        </div>
      </div>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
        <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
          {rows.map((q) => (
            <Card key={q.id}><CardContent className="p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="text-[10px]">{q.subject}</Badge>
                    <Badge variant="outline" className="text-[10px]">{q.topic}</Badge>
                    <Badge variant="outline" className="text-[10px]">{q.questionType}</Badge>
                    <Badge variant="outline" className="text-[10px]">{q.difficulty}</Badge>
                    {q.aiGenerated && <Badge className="bg-amber-100 text-amber-700 text-[10px]">AI</Badge>}
                  </div>
                  <div className="mt-1 line-clamp-2">{q.questionText}</div>
                </div>
                <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDelete(q)}><Trash2 className="w-3 h-3" /></Button>
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Create Question</DialogTitle><DialogDescription>5 question types supported: mcq_single, mcq_multiple, subjective, numerical, assertion_reason, match_the_following.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Subject</Label><Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
              <div><Label>Topic</Label><Input value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} placeholder="Calculus - Limits" /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Type</Label><Select value={form.questionType} onValueChange={(v) => setForm({ ...form, questionType: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{QUESTION_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select></div>
              <div><Label>Difficulty</Label><Select value={form.difficulty} onValueChange={(v) => setForm({ ...form, difficulty: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{DIFFICULTIES.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select></div>
            </div>
            <div><Label>Question text</Label><Textarea rows={3} value={form.questionText} onChange={(e) => setForm({ ...form, questionText: e.target.value })} /></div>
            <div><Label>Options JSON (MCQ)</Label><Textarea rows={3} value={form.optionsJson} onChange={(e) => setForm({ ...form, optionsJson: e.target.value })} placeholder='[{"key":"A","text":"Option A"}]' /></div>
            <div><Label>Correct answer JSON</Label><Textarea rows={2} value={form.correctAnswerJson} onChange={(e) => setForm({ ...form, correctAnswerJson: e.target.value })} placeholder='"A" or ["A","B"] or "42"' /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Marks</Label><Input type="number" value={form.marks} onChange={(e) => setForm({ ...form, marks: +e.target.value })} /></div>
              <div><Label>Negative marks</Label><Input type="number" step="0.25" value={form.negativeMarks} onChange={(e) => setForm({ ...form, negativeMarks: +e.target.value })} /></div>
            </div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleSave}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <QuestionsImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={() => { load(); setImportOpen(false) }} />
    </div>
  )
}

function QuestionsImportDialog({ open, onOpenChange, onImported }: { open: boolean; onOpenChange: (o: boolean) => void; onImported: () => void }) {
  const [text, setText] = useState("")
  const [importing, setImporting] = useState(false)
  const handleImport = async () => {
    setImporting(true)
    try {
      const parsed = JSON.parse(text)
      if (!Array.isArray(parsed)) { toast.error("Input must be a JSON array of question objects"); setImporting(false); return }
      const r = await api.post<{ imported: number; failed: number }>("/api/v1/coaching/questions/import", { questions: parsed })
      toast.success(`Imported ${r.imported} of ${r.imported + r.failed} questions`)
      onImported()
    } catch (err: any) {
      toast.error(err.message || "Invalid JSON")
    } finally {
      setImporting(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Bulk import questions</DialogTitle><DialogDescription>Paste a JSON array of question objects. Schema per question: subject, topic, questionType, questionText, optionsJson, correctAnswerJson, marks, negativeMarks, difficulty.</DialogDescription></DialogHeader>
        <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder='[{"subject":"Physics","topic":"Calculus","questionType":"mcq_single","questionText":"What is 2+2?","optionsJson":[{"key":"A","text":"3"},{"key":"B","text":"4"}],"correctAnswerJson":"B","marks":4,"difficulty":"easy"}]' />
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={handleImport} disabled={importing}>{importing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Import</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
