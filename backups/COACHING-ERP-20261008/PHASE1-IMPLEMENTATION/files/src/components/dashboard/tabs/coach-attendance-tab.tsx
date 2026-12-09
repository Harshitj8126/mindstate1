"use client"

// src/components/dashboard/tabs/coach-attendance-tab.tsx
//
// Phase 1 — Coaching ERP Academic Core
// Batch selector + date selector → student list with per-student attendance
// radio (present/absent/late). Bulk "Mark All Present" button. Save calls
// POST /api/v1/coaching/attendance/bulk. Monthly report view.

import { useEffect, useState, useMemo } from "react"
import { Calendar, Check, X, Clock, Loader2, CheckCheck, BarChart3 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

type AttendanceStatus = "present" | "absent" | "late" | "excused"
const STATUS_CONFIG: Record<AttendanceStatus, { label: string; color: string; icon: any }> = {
  present: { label: "Present", color: "bg-green-500", icon: Check },
  absent: { label: "Absent", color: "bg-red-500", icon: X },
  late: { label: "Late", color: "bg-amber-500", icon: Clock },
  excused: { label: "Excused", color: "bg-blue-500", icon: Calendar },
}

export function CoachAttendanceTab({ me }: { me: any }) {
  return (
    <Tabs defaultValue="mark">
      <TabsList>
        <TabsTrigger value="mark"><CheckCheck className="w-4 h-4 mr-2" /> Mark</TabsTrigger>
        <TabsTrigger value="report"><BarChart3 className="w-4 h-4 mr-2" /> Report</TabsTrigger>
      </TabsList>
      <TabsContent value="mark" className="mt-4"><MarkAttendancePanel /></TabsContent>
      <TabsContent value="report" className="mt-4"><AttendanceReportPanel /></TabsContent>
    </Tabs>
  )
}

function MarkAttendancePanel() {
  const [batches, setBatches] = useState<any[]>([])
  const [batchId, setBatchId] = useState<string>("")
  const [date, setDate] = useState<string>(new Date().toISOString().split("T")[0])
  const [students, setStudents] = useState<any[]>([])
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({})
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (!batchId) return
    setLoading(true)
    api.get<{ students: any[] }>("/api/v1/coaching/students?batchId=" + batchId).then((r) => {
      setStudents(r.students || [])
      // Pre-load existing attendance for this date if any
      api.get<{ rows: any[] }>(`/api/v1/coaching/attendance?batchId=${batchId}&fromDate=${date}&toDate=${date}`).then((ar) => {
        const m: Record<string, AttendanceStatus> = {}
        for (const s of r.students || []) {
          const existing = ar.rows?.find((a: any) => a.studentId === s.id)
          m[s.id] = (existing?.status as AttendanceStatus) || "present"
        }
        setMarks(m)
      }).catch(() => {
        const m: Record<string, AttendanceStatus> = {}
        for (const s of r.students || []) m[s.id] = "present"
        setMarks(m)
      }).finally(() => setLoading(false))
    }).catch(() => setLoading(false))
  }, [batchId, date])

  const setStatus = (sid: string, s: AttendanceStatus) => setMarks((m) => ({ ...m, [sid]: s }))
  const markAllPresent = () => {
    const m: Record<string, AttendanceStatus> = {}
    for (const s of students) m[s.id] = "present"
    setMarks(m)
  }
  const save = async () => {
    if (!batchId || !date) { toast.error("Select batch and date"); return }
    if (students.length === 0) { toast.error("No students in this batch"); return }
    setSaving(true)
    try {
      const entries = students.map((s) => ({ studentId: s.id, status: marks[s.id] || "present" }))
      const r = await api.post<{ marked: number }>("/api/v1/coaching/attendance/bulk", { batchId, date, entries })
      toast.success(`Marked ${r.marked} attendance records`)
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <Label>Batch</Label>
              <Select value={batchId} onValueChange={setBatchId}>
                <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                <SelectContent className="max-h-72">{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} ({b.course})</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>Date</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <Button variant="outline" onClick={markAllPresent}><CheckCheck className="w-4 h-4 mr-2" /> Mark All Present</Button>
              <Button onClick={save} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Save
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : !batchId ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Select a batch to load student list.</CardContent></Card>
      ) : students.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No students in this batch.</CardContent></Card>
      ) : (
        <div className="space-y-2">
          {students.map((s) => {
            const status = marks[s.id] || "present"
            return (
              <Card key={s.id}><CardContent className="p-3 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-sm">{s.name}</div>
                  <div className="text-xs text-muted-foreground">{s.phone}{s.parentName ? ` · parent: ${s.parentName}` : ""}</div>
                </div>
                <div className="flex items-center gap-1">
                  {(Object.keys(STATUS_CONFIG) as AttendanceStatus[]).map((st) => {
                    const cfg = STATUS_CONFIG[st]
                    const Icon = cfg.icon
                    const active = status === st
                    return (
                      <Button
                        key={st}
                        size="sm"
                        variant={active ? "default" : "outline"}
                        onClick={() => setStatus(s.id, st)}
                        className={cn(active ? cfg.color + " text-white hover:opacity-90" : "")}
                        title={cfg.label}
                      >
                        <Icon className="w-3 h-3 mr-1" /> {cfg.label}
                      </Button>
                    )
                  })}
                </div>
              </CardContent></Card>
            )
          })}
        </div>
      )}
    </div>
  )
}

function AttendanceReportPanel() {
  const [batches, setBatches] = useState<any[]>([])
  const [batchId, setBatchId] = useState<string>("")
  const [month, setMonth] = useState<string>(new Date().toISOString().split("T")[0].slice(0, 7))  // YYYY-MM
  const [students, setStudents] = useState<any[]>([])
  const [reports, setReports] = useState<Record<string, any>>({})
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (!batchId) return
    setLoading(true)
    api.get<{ students: any[] }>("/api/v1/coaching/students?batchId=" + batchId).then(async (r) => {
      setStudents(r.students || [])
      const newReports: Record<string, any> = {}
      // Sequential fetch (could parallelize but limit to avoid server overload)
      for (const s of r.students || []) {
        try {
          const rep = await api.get<{ report: any }>(`/api/v1/coaching/attendance/report?studentId=${s.id}&month=${month}`)
          newReports[s.id] = rep.report
        } catch { /* empty */ }
      }
      setReports(newReports)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [batchId, month])

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <Label>Batch</Label>
              <Select value={batchId} onValueChange={setBatchId}>
                <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                <SelectContent className="max-h-72">{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} ({b.course})</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>Month</Label>
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>
      {loading ? <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin" /></div> : !batchId ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Select a batch.</CardContent></Card>
      ) : students.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">No students in this batch.</CardContent></Card>
      ) : (
        <Card>
          <CardHeader><CardTitle className="text-sm">Attendance Report — {month}</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50">
                  <tr>
                    <th className="text-left p-2">Student</th>
                    <th className="text-right p-2">Present</th>
                    <th className="text-right p-2">Absent</th>
                    <th className="text-right p-2">Late</th>
                    <th className="text-right p-2">Excused</th>
                    <th className="text-right p-2">Total</th>
                    <th className="text-right p-2">%</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => {
                    const r = reports[s.id]
                    const pct = r?.attendancePercent || 0
                    const pctColor = pct >= 75 ? "text-green-700" : pct >= 50 ? "text-amber-700" : "text-red-700"
                    return (
                      <tr key={s.id} className="border-b">
                        <td className="p-2 font-medium">{s.name}</td>
                        <td className="text-right p-2 text-green-700">{r?.present || 0}</td>
                        <td className="text-right p-2 text-red-700">{r?.absent || 0}</td>
                        <td className="text-right p-2 text-amber-700">{r?.late || 0}</td>
                        <td className="text-right p-2 text-blue-700">{r?.excused || 0}</td>
                        <td className="text-right p-2">{r?.totalMarked || 0}</td>
                        <td className={cn("text-right p-2 font-bold", pctColor)}>{pct}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
