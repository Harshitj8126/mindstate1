"use client"

// src/components/dashboard/tabs/coach-performance-tab.tsx
//
// Phase 1 — Coaching ERP Academic Core
// Sub-tabs: Report Cards | Analytics | Leaderboard | Scholarships
// Uses recharts for line/radar charts.

import { useEffect, useState } from "react"
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Legend,
} from "recharts"
import {
  Award, FileText, TrendingUp, Trophy, Plus, Eye, Loader2, Trash2, Send,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

const SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology", "English", "GK"]
const SCHOLARSHIP_TYPES = ["merit", "sibling", "single_girl_child", "financial_need", "talent", "early_bird"]

export function CoachPerformanceTab({ me }: { me: any }) {
  return (
    <Tabs defaultValue="report-cards">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="report-cards"><FileText className="w-4 h-4 mr-2" /> Report Cards</TabsTrigger>
        <TabsTrigger value="analytics"><TrendingUp className="w-4 h-4 mr-2" /> Analytics</TabsTrigger>
        <TabsTrigger value="leaderboard"><Trophy className="w-4 h-4 mr-2" /> Leaderboard</TabsTrigger>
        <TabsTrigger value="scholarships"><Award className="w-4 h-4 mr-2" /> Scholarships</TabsTrigger>
      </TabsList>
      <TabsContent value="report-cards" className="mt-4"><ReportCardsPanel /></TabsContent>
      <TabsContent value="analytics" className="mt-4"><AnalyticsPanel /></TabsContent>
      <TabsContent value="leaderboard" className="mt-4"><LeaderboardPanel /></TabsContent>
      <TabsContent value="scholarships" className="mt-4"><ScholarshipsPanel /></TabsContent>
    </Tabs>
  )
}

function useStudents() {
  const [students, setStudents] = useState<any[]>([])
  useEffect(() => {
    api.get<{ students: any[] }>("/api/v1/coaching/students").then((r) => setStudents(r.students || [])).catch(() => {})
  }, [])
  return students
}

function useBatches() {
  const [batches, setBatches] = useState<any[]>([])
  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])
  return batches
}

// ─── ReportCardsPanel ──────────────────────────────────────────────────────
function ReportCardsPanel() {
  const students = useStudents()
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ studentId: "", academicYear: new Date().getFullYear() + "-" + (new Date().getFullYear() + 1), term: "Q1", teacherRemarks: "" })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/report-cards?limit=100").then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    try {
      await api.post("/api/v1/coaching/report-cards", form)
      toast.success("Report card generated (draft)")
      setCreateOpen(false)
      load()
    } catch (err: any) { toast.error(err.message) }
  }
  const handlePublish = async (rc: any) => {
    try { await api.post(`/api/v1/coaching/report-cards/${rc.id}/publish`, {}); toast.success("Report card published"); load() } catch (err: any) { toast.error(err.message) }
  }
  const handleViewPdf = async (rc: any) => {
    const r = await api.get<{ reportCard: any }>(`/api/v1/coaching/report-cards/${rc.id}`)
    if (r.reportCard?.pdfUrl) {
      window.open(r.reportCard.pdfUrl, "_blank")
    } else {
      toast.error("PDF URL not available — publish the report card first")
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">Total: {rows.length} report cards</div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Generate</Button>
      </div>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : rows.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No report cards yet. Click "Generate" to create one.</CardContent></Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[600px] overflow-y-auto pr-1">
          {rows.map((rc) => (
            <Card key={rc.id}><CardContent className="p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div className="font-medium text-sm">{rc.student?.name}</div>
                <Badge className={cn(rc.status === "published" ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-700", "text-[10px]")}>{rc.status}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">{rc.academicYear} · {rc.term}</div>
              <div className="text-xs">Total: <b>{rc.totalMarks}</b> / {rc.totalMaxMarks} · {rc.percentage}%</div>
              {(rc.classRank || rc.batchRank) && <div className="text-xs">Class rank: <b>{rc.classRank || "—"}</b> · Batch rank: <b>{rc.batchRank || "—"}</b></div>}
              {rc.percentile !== null && rc.percentile !== undefined && <div className="text-xs">Percentile: {rc.percentile}</div>}
              <div className="flex items-center gap-1 pt-2 border-t">
                <Button size="sm" variant="ghost" className="h-7" onClick={() => handleViewPdf(rc)} title="View PDF"><Eye className="w-3 h-3" /></Button>
                {rc.status === "draft" && <Button size="sm" variant="ghost" className="h-7" onClick={() => handlePublish(rc)} title="Publish"><Send className="w-3 h-3" /></Button>}
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Generate Report Card</DialogTitle><DialogDescription>Aggregates the student's published exam attempts for the term.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div><Label>Student</Label>
              <Select value={form.studentId} onValueChange={(v) => setForm({ ...form, studentId: v })}>
                <SelectTrigger><SelectValue placeholder="Select student" /></SelectTrigger>
                <SelectContent className="max-h-72">{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Academic year</Label><Input value={form.academicYear} onChange={(e) => setForm({ ...form, academicYear: e.target.value })} placeholder="2025-26" /></div>
              <div><Label>Term</Label>
                <Select value={form.term} onValueChange={(v) => setForm({ ...form, term: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{["Q1", "Q2", "Q3", "Q4", "Final"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Teacher remarks</Label><Input value={form.teacherRemarks} onChange={(e) => setForm({ ...form, teacherRemarks: e.target.value })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleSave}>Generate draft</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── AnalyticsPanel ────────────────────────────────────────────────────────
function AnalyticsPanel() {
  const students = useStudents()
  const [studentId, setStudentId] = useState<string>("")
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    if (!studentId) return
    setLoading(true)
    try {
      const r = await api.get<{ overall: any; trends: any[]; mastery: any }>(`/api/v1/coaching/performance/student/${studentId}`)
      setData(r)
    } catch (err: any) { toast.error(err.message) } finally { setLoading(false) }
  }
  useEffect(() => { if (studentId) load() }, [studentId])

  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4">
        <Label>Select student to view performance</Label>
        <Select value={studentId} onValueChange={setStudentId}>
          <SelectTrigger className="mt-1"><SelectValue placeholder="Select student" /></SelectTrigger>
          <SelectContent className="max-h-72">{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
        </Select>
      </CardContent></Card>

      {!studentId ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Select a student to view analytics.</CardContent></Card>
      ) : loading ? (
        <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : !data ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No published attempts yet for this student.</CardContent></Card>
      ) : (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Total attempts</div><div className="text-2xl font-bold">{data.overall?.totalAttempts || 0}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Avg marks</div><div className="text-2xl font-bold">{(data.overall?.avgMarks || 0).toFixed(1)}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Subjects attempted</div><div className="text-2xl font-bold">{Object.keys(data.overall?.subjectWise || {}).length}</div></CardContent></Card>
          </div>

          <Card>
            <CardHeader><CardTitle className="text-sm">Subject-wise trend (last 6 exams)</CardTitle></CardHeader>
            <CardContent className="p-4">
              {data.trends && data.trends.length > 0 ? (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.trends.map((t: any) => ({ name: t.examName || "Exam", [t.subject || "Subject"]: t.percentage }))}>
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis unit="%" domain={[0, 100]} />
                      <Tooltip />
                      <Legend />
                      {Array.from(new Set(data.trends.map((t: any) => t.subject))).map((subj) => (
                        <Line key={subj} type="monotone" dataKey={subj} stroke={COLORS[subj as string] || "#8884d8"} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : <div className="text-center text-muted-foreground py-6 text-sm">No published attempts.</div>}
            </CardContent>
          </Card>

          {data.mastery?.topics && Object.keys(data.mastery.topics).length > 0 && (
            <Card>
              <CardHeader><CardTitle className="text-sm">Topic-wise mastery ({data.mastery.subject})</CardTitle></CardHeader>
              <CardContent className="p-4">
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={Object.entries(data.mastery.topics).map(([topic, st]: any) => ({ topic, mastery: st.percentage }))}>
                      <PolarGrid />
                      <PolarAngleAxis dataKey="topic" tick={{ fontSize: 10 }} />
                      <PolarRadiusAxis domain={[0, 100]} />
                      <Radar name="Mastery" dataKey="mastery" stroke="#8884d8" fill="#8884d8" fillOpacity={0.6} />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

const COLORS: Record<string, string> = {
  Physics: "#3b82f6",
  Chemistry: "#10b981",
  Maths: "#f59e0b",
  Biology: "#ec4899",
  English: "#8b5cf6",
  GK: "#06b6d4",
}

// ─── LeaderboardPanel ─────────────────────────────────────────────────────
function LeaderboardPanel() {
  const batches = useBatches()
  const [scope, setScope] = useState<string>("batch")
  const [batchId, setBatchId] = useState<string>("")
  const [period, setPeriod] = useState<string>("monthly")
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>(`/api/v1/coaching/leaderboard?scope=${scope}&scopeId=${batchId}&period=${period}`).then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { if (scope === "batch" && batches.length > 0 && !batchId) setBatchId(batches[0].id) }, [batches])
  useEffect(() => { load() }, [scope, batchId, period])

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      // Compute period start/end for the current month
      const now = new Date()
      const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59).toISOString()
      await api.post("/api/v1/coaching/leaderboard/refresh", {
        scope, scopeId: batchId || null, period, periodStart: start, periodEnd: end,
      })
      toast.success("Leaderboard refreshed")
      load()
    } catch (err: any) { toast.error(err.message) } finally { setRefreshing(false) }
  }

  const rankings = rows[0]?.rankingsParsed || []

  return (
    <div className="space-y-4">
      <Card><CardContent className="p-4">
        <div className="grid sm:grid-cols-4 gap-3">
          <div><Label>Scope</Label>
            <Select value={scope} onValueChange={(v) => setScope(v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="batch">Batch</SelectItem>
                <SelectItem value="course">Course</SelectItem>
                <SelectItem value="all_batches">All batches</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {scope === "batch" && (
            <div><Label>Batch</Label>
              <Select value={batchId} onValueChange={setBatchId}>
                <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                <SelectContent className="max-h-72">{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div><Label>Period</Label>
            <Select value={period} onValueChange={setPeriod}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{["weekly", "monthly", "term", "all_time"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="flex items-end">
            <Button onClick={handleRefresh} disabled={refreshing} variant="outline" className="w-full">
              {refreshing && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Refresh
            </Button>
          </div>
        </div>
      </CardContent></Card>

      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : rankings.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No rankings yet — click Refresh.</CardContent></Card>
      ) : (
        <Card>
          <CardHeader><CardTitle className="text-sm">Leaderboard ({rankings.length} ranked)</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50">
                  <tr>
                    <th className="text-left p-2">Rank</th>
                    <th className="text-left p-2">Student</th>
                    <th className="text-right p-2">Total marks</th>
                    <th className="text-right p-2">Attempts</th>
                    <th className="text-right p-2">Percentile</th>
                  </tr>
                </thead>
                <tbody>
                  {rankings.slice(0, 50).map((r: any, i: number) => (
                    <tr key={r.studentId} className="border-b">
                      <td className="p-2 font-bold">{r.rank || i + 1}</td>
                      <td className="p-2">{r.studentName}</td>
                      <td className="text-right p-2">{r.totalMarks}</td>
                      <td className="text-right p-2">{r.attemptCount}</td>
                      <td className="text-right p-2 font-bold">{r.percentile}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── ScholarshipsPanel ────────────────────────────────────────────────────
function ScholarshipsPanel() {
  const students = useStudents()
  const [rows, setRows] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ studentId: "", type: "merit", percentage: 50, validFrom: "", validTo: "", renewalCondition: "rank < 50 in next mock", notes: "" })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/scholarships?limit=100").then((r) => setRows(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleSave = async () => {
    try {
      await api.post("/api/v1/coaching/scholarships", form)
      toast.success("Scholarship created")
      setCreateOpen(false)
      load()
    } catch (err: any) { toast.error(err.message) }
  }
  const handleRevoke = async (s: any) => {
    if (!confirm(`Revoke scholarship for ${s.student?.name}?`)) return
    try { await api.delete(`/api/v1/coaching/scholarships/${s.id}`); toast.success("Scholarship revoked"); load() } catch (err: any) { toast.error(err.message) }
  }
  const handleCheckEligibility = async (s: any) => {
    try {
      const r = await api.patch<{ eligible: boolean; reason: string }>(`/api/v1/coaching/scholarships/${s.id}?action=check-eligibility`, {})
      if (r.eligible) toast.success(`Eligible for renewal`)
      else toast.error(`Not eligible: ${r.reason}`)
    } catch (err: any) { toast.error(err.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-muted-foreground">Total: {rows.length} scholarships</div>
        <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Create</Button>
      </div>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : rows.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No scholarships yet.</CardContent></Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rows.map((s) => (
            <Card key={s.id}><CardContent className="p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div className="font-medium text-sm">{s.student?.name}</div>
                <Badge className={cn(s.status === "active" ? "bg-green-100 text-green-700" : s.status === "revoked" ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-700", "text-[10px]")}>{s.status}</Badge>
              </div>
              <div className="text-xs"><Badge variant="outline" className="text-[10px]">{s.type}</Badge> · {s.percentage}%</div>
              <div className="text-xs text-muted-foreground">Valid: {new Date(s.validFrom).toLocaleDateString()} → {s.validTo ? new Date(s.validTo).toLocaleDateString() : "—"}</div>
              {s.renewalCondition && <div className="text-xs text-muted-foreground">Renewal: {s.renewalCondition}</div>}
              <div className="flex items-center gap-1 pt-2 border-t">
                {s.status === "active" && s.renewalCondition && <Button size="sm" variant="ghost" className="h-7" onClick={() => handleCheckEligibility(s)} title="Check renewal eligibility"><Eye className="w-3 h-3" /></Button>}
                {s.status === "active" && <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleRevoke(s)}><Trash2 className="w-3 h-3" /></Button>}
              </div>
            </CardContent></Card>
          ))}
        </div>
      )}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create Scholarship</DialogTitle><DialogDescription>Track merit / sibling / financial-need / talent scholarships per student.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div><Label>Student</Label>
              <Select value={form.studentId} onValueChange={(v) => setForm({ ...form, studentId: v })}>
                <SelectTrigger><SelectValue placeholder="Select student" /></SelectTrigger>
                <SelectContent className="max-h-72">{students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Type</Label>
                <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{SCHOLARSHIP_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Percentage (0-100)</Label><Input type="number" value={form.percentage} onChange={(e) => setForm({ ...form, percentage: +e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Valid from</Label><Input type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} /></div>
              <div><Label>Valid to</Label><Input type="date" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} /></div>
            </div>
            <div><Label>Renewal condition</Label><Input value={form.renewalCondition} onChange={(e) => setForm({ ...form, renewalCondition: e.target.value })} placeholder="rank < 50 in next mock" /></div>
            <div><Label>Notes</Label><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleSave}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
