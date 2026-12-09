"use client"

// src/components/dashboard/tabs/coach-timetable-tab.tsx
//
// Phase 2 — Coaching ERP Operations Core
// Sub-tabs: Weekly | Daily | Agenda

import { useEffect, useState } from "react"
import {
  CalendarDays, Plus, Pencil, Trash2, Loader2, AlertCircle, Clock, List,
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

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const HOURS = Array.from({ length: 15 }, (_, i) => i + 7)  // 7 AM to 9 PM
const SLOT_TYPES = ["lecture", "lab", "test", "revision", "doubt_session"]

function isoDay(d: Date): number {  // JS getDay returns 0=Sun; convert to Mon=0..Sun=6
  return (d.getUTCDay() + 6) % 7
}

export function CoachTimetableTab() {
  return (
    <Tabs defaultValue="weekly" className="w-full">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="weekly"><CalendarDays className="w-4 h-4 mr-2" /> Weekly</TabsTrigger>
        <TabsTrigger value="daily"><Clock className="w-4 h-4 mr-2" /> Daily</TabsTrigger>
        <TabsTrigger value="agenda"><List className="w-4 h-4 mr-2" /> Agenda</TabsTrigger>
      </TabsList>
      <TabsContent value="weekly" className="mt-4"><WeeklyPanel /></TabsContent>
      <TabsContent value="daily" className="mt-4"><DailyPanel /></TabsContent>
      <TabsContent value="agenda" className="mt-4"><AgendaPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Shared hooks ─────────────────────────────────────────────────────────
function useBatches() {
  const [batches, setBatches] = useState<any[]>([])
  useEffect(() => {
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((r) => setBatches(r.batches || [])).catch(() => {})
  }, [])
  return batches
}

function useFaculties() {
  const [faculties, setFaculties] = useState<any[]>([])
  useEffect(() => {
    api.get<{ rows: any[] }>("/api/v1/coaching/faculties?limit=200").then((r) => setFaculties(r.rows || [])).catch(() => {})
  }, [])
  return faculties
}

function useTimetables(batchId: string | null) {
  const [timetables, setTimetables] = useState<any[]>([])
  useEffect(() => {
    if (!batchId) return
    api.get<{ rows: any[] }>(`/api/v1/coaching/timetables?batchId=${batchId}&limit=100`).then((r) => setTimetables(r.rows || [])).catch(() => {})
  }, [batchId])
  return timetables
}

function startOfWeek(d: Date): Date {
  const date = new Date(d)
  date.setUTCHours(0, 0, 0, 0)
  const day = (date.getUTCDay() + 6) % 7  // 0 = Monday
  date.setUTCDate(date.getUTCDate() - day)
  return date
}

function timeToHour(t: string): number {
  const [h] = t.split(":").map(Number)
  return h
}

// ─── Weekly panel ─────────────────────────────────────────────────────────
function WeeklyPanel() {
  const batches = useBatches()
  const faculties = useFaculties()
  const [batchId, setBatchId] = useState<string>("")
  const [weekStart, setWeekStart] = useState<Date>(startOfWeek(new Date()))
  const [slots, setSlots] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [editSlot, setEditSlot] = useState<any | null>(null)
  const [createTtOpen, setCreateTtOpen] = useState(false)

  const timetables = useTimetables(batchId || null)

  // Load slots for this batch + week
  useEffect(() => {
    if (!batchId) return
    setLoading(true)
    // Just fetch the timetable(s) for this batch + their slots
    api.get<{ rows: any[] }>(`/api/v1/coaching/timetables?batchId=${batchId}&limit=10`).then(async (r) => {
      const tts = r.rows || []
      if (tts.length === 0) { setSlots([]); return }
      // Fetch slots from the first active/draft timetable
      const tt = tts[0]
      const slotRes = await api.get<{ slots: any[] }>(`/api/v1/coaching/timetables/${tt.id}/slots`)
      setSlots(slotRes.slots || [])
    }).catch(() => {}).finally(() => setLoading(false))
  }, [batchId, timetables.length])

  const handleCreateTimetable = async (form: any) => {
    try {
      await api.post("/api/v1/coaching/timetables", form)
      toast.success("Timetable created")
      setCreateTtOpen(false)
    } catch (e: any) { toast.error(e.message) }
  }

  const handleAddSlot = async (form: any) => {
    if (!timetables.length) { toast.error("Create a timetable first"); return }
    try {
      await api.post(`/api/v1/coaching/timetables/${timetables[0].id}/slots`, form)
      toast.success("Slot added")
      setAddOpen(false)
      // Reload slots
      const slotRes = await api.get<{ slots: any[] }>(`/api/v1/coaching/timetables/${timetables[0].id}/slots`)
      setSlots(slotRes.slots || [])
    } catch (e: any) {
      // Re-throw so SlotDialog can render inline clash preview
      throw e
    }
  }

  const handleDeleteSlot = async (slotId: string) => {
    if (!confirm("Delete this slot?")) return
    if (!timetables.length) return
    try {
      await api.delete(`/api/v1/coaching/timetables/${timetables[0].id}/slots/${slotId}`)
      toast.success("Slot deleted")
      const slotRes = await api.get<{ slots: any[] }>(`/api/v1/coaching/timetables/${timetables[0].id}/slots`)
      setSlots(slotRes.slots || [])
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      {/* Top controls */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Select value={batchId || "none"} onValueChange={(v) => setBatchId(v === "none" ? "" : v)}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Select batch" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No batch</SelectItem>
              {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} — {b.course}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => setWeekStart(new Date(weekStart.getTime() - 7 * 24 * 3600 * 1000))}>← Prev</Button>
          <Button variant="outline" onClick={() => setWeekStart(startOfWeek(new Date()))}>Today</Button>
          <Button variant="outline" onClick={() => setWeekStart(new Date(weekStart.getTime() + 7 * 24 * 3600 * 1000))}>Next →</Button>
        </div>
        <Button onClick={() => setCreateTtOpen(true)} variant="outline"><Plus className="w-4 h-4 mr-2" /> New Timetable</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : !batchId ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">Select a batch to view its weekly timetable.</CardContent></Card>
      ) : timetables.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No timetable for this batch yet. Click "New Timetable" to create.</CardContent></Card>
      ) : (
        <>
          {/* Weekly grid */}
          <Card>
            <CardContent className="p-2 overflow-x-auto">
              <div className="min-w-[900px]">
                {/* Header row */}
                <div className="grid grid-cols-8 gap-1 mb-1">
                  <div className="text-xs font-medium text-muted-foreground p-2">Hour</div>
                  {DAYS.map((d, i) => {
                    const date = new Date(weekStart)
                    date.setUTCDate(date.getUTCDate() + i)
                    return (
                      <div key={d} className="text-center text-xs font-medium p-2">
                        <div>{d}</div>
                        <div className="text-muted-foreground">{date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</div>
                      </div>
                    )
                  })}
                </div>
                {/* Time rows */}
                {HOURS.map((h) => (
                  <div key={h} className="grid grid-cols-8 gap-1 mb-1">
                    <div className="text-xs text-muted-foreground p-2 text-right">{h}:00</div>
                    {DAYS.map((_, dayIdx) => {
                      // Find slots for this day+hour
                      const slot = slots.find((s) => {
                        if (s.dayOfWeek === null && s.specificDate) {
                          // One-off slot
                          const d = new Date(s.specificDate)
                          const slotDayIdx = (d.getUTCDay() + 6) % 7
                          return slotDayIdx === dayIdx && timeToHour(s.startTime) === h
                        }
                        // Recurring slot — dayOfWeek is 0=Sun in our DB; convert to Mon=0
                        const dow = s.dayOfWeek === 0 ? 6 : s.dayOfWeek - 1
                        return dow === dayIdx && timeToHour(s.startTime) === h
                      })
                      return (
                        <div
                          key={dayIdx}
                          className={cn(
                            "min-h-[48px] border rounded p-1 cursor-pointer hover:bg-muted/30",
                            slot ? "bg-blue-50 border-blue-300" : "border-dashed",
                          )}
                          onClick={() => slot ? setEditSlot(slot) : setAddOpen({ dayIdx, hour: h })}
                        >
                          {slot && (
                            <div className="text-xs">
                              <p className="font-semibold">{slot.subject}</p>
                              <p className="text-muted-foreground">{slot.startTime}-{slot.endTime}</p>
                              {slot.faculty && <p className="text-muted-foreground">{slot.faculty.name}</p>}
                              {slot.roomId && <Badge className="text-[10px] mt-1">Room: {slot.roomId}</Badge>}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Button onClick={() => setAddOpen({ dayIdx: 0, hour: 7 })}><Plus className="w-4 h-4 mr-2" /> Add Slot</Button>
        </>
      )}

      {/* Create timetable dialog */}
      {createTtOpen && <CreateTimetableDialog batchId={batchId} onClose={() => setCreateTtOpen(false)} onCreate={handleCreateTimetable} />}

      {/* Add/Edit slot dialog */}
      {(addOpen || editSlot) && (
        <SlotDialog
          slot={editSlot}
          faculties={faculties}
          onClose={() => { setAddOpen(false); setEditSlot(null) }}
          onSave={async (form) => {
            if (editSlot) {
              try {
                await api.patch(`/api/v1/coaching/timetables/${timetables[0].id}/slots/${editSlot.id}`, form)
                toast.success("Slot updated")
                const slotRes = await api.get<{ slots: any[] }>(`/api/v1/coaching/timetables/${timetables[0].id}/slots`)
                setSlots(slotRes.slots || [])
                setEditSlot(null)
              } catch (e: any) {
                // Re-throw so SlotDialog can render inline clash preview
                throw e
              }
            } else {
              await handleAddSlot(form)
            }
          }}
          onDelete={editSlot ? () => handleDeleteSlot(editSlot.id) : undefined}
        />
      )}
    </div>
  )
}

function CreateTimetableDialog({ batchId, onClose, onCreate }: { batchId: string; onClose: () => void; onCreate: (form: any) => void }) {
  const [form, setForm] = useState<any>({ batchId: batchId || "", academicYear: "2025-26", effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: "" })
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>New Timetable</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><Label>Batch</Label><Input value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })} /></div>
          <div><Label>Academic Year</Label><Input value={form.academicYear} onChange={(e) => setForm({ ...form, academicYear: e.target.value })} /></div>
          <div><Label>Effective From</Label><Input type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></div>
          <div><Label>Effective To (optional)</Label><Input type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} /></div>
        </div>
        <DialogFooter><Button onClick={() => onCreate({ ...form, effectiveTo: form.effectiveTo || null })}>Create</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SlotDialog({ slot, faculties, onClose, onSave, onDelete }: {
  slot: any; faculties: any[]; onClose: () => void; onSave: (form: any) => Promise<void>; onDelete?: () => void
}) {
  const [form, setForm] = useState<any>({
    facultyId: slot?.facultyId || "none",
    dayOfWeek: slot?.dayOfWeek ?? 1,
    specificDate: slot?.specificDate?.slice(0, 10) || "",
    startTime: slot?.startTime || "07:00",
    endTime: slot?.endTime || "10:00",
    subject: slot?.subject || "",
    roomId: slot?.roomId || "",
    topic: slot?.topic || "",
    slotType: slot?.slotType || "lecture",
    override: false,
  })
  const [clashes, setClashes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  // Clear clashes whenever a relevant form field changes
  const updateForm = (next: any) => {
    setForm(next)
    if (clashes.length) setClashes([])
  }

  const handleSave = async () => {
    setBusy(true)
    setClashes([])
    try {
      await onSave({
        ...form,
        facultyId: form.facultyId === "none" ? null : form.facultyId,
        dayOfWeek: form.specificDate ? null : form.dayOfWeek,
        specificDate: form.specificDate || null,
        roomId: form.roomId || null,
      })
    } catch (e: any) {
      const msg = e?.message || ""
      // Parse error message format: "Clash detected: <m1>; <m2>. Pass override=true..." or "Clash detected on update: <m1>; <m2>..."
      const m = msg.match(/Clash detected(?:\s+on\s+update)?\s*:\s*(.+?)(?:\.\s*Pass override|$)/i)
      if (m && m[1]) {
        const parsed = m[1].split("; ").map((s) => s.trim()).filter(Boolean)
        setClashes(parsed.length > 0 ? parsed : [msg])
      } else {
        setClashes([msg || "Failed to save slot"])
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{slot ? "Edit Slot" : "Add Slot"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Label>Subject</Label><Input value={form.subject} onChange={(e) => updateForm({ ...form, subject: e.target.value })} /></div>
          <div><Label>Faculty</Label>
            <Select value={form.facultyId} onValueChange={(v) => updateForm({ ...form, facultyId: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No faculty</SelectItem>
                {faculties.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div><Label>Slot Type</Label>
            <Select value={form.slotType} onValueChange={(v) => updateForm({ ...form, slotType: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{SLOT_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div><Label>Day of Week (0=Sun)</Label><Input type="number" min={0} max={6} value={form.dayOfWeek} onChange={(e) => updateForm({ ...form, dayOfWeek: Number(e.target.value) })} /></div>
          <div><Label>Specific Date (one-off)</Label><Input type="date" value={form.specificDate} onChange={(e) => updateForm({ ...form, specificDate: e.target.value })} /></div>
          <div><Label>Start Time</Label><Input type="time" value={form.startTime} onChange={(e) => updateForm({ ...form, startTime: e.target.value })} /></div>
          <div><Label>End Time</Label><Input type="time" value={form.endTime} onChange={(e) => updateForm({ ...form, endTime: e.target.value })} /></div>
          <div><Label>Room ID</Label><Input value={form.roomId} onChange={(e) => updateForm({ ...form, roomId: e.target.value })} /></div>
          <div className="col-span-2"><Label>Topic</Label><Input value={form.topic} onChange={(e) => updateForm({ ...form, topic: e.target.value })} /></div>
          <div className="col-span-2 flex items-center gap-2">
            <input type="checkbox" id="override" checked={form.override} onChange={(e) => updateForm({ ...form, override: e.target.checked })} />
            <Label htmlFor="override">Override clash detection (save anyway)</Label>
          </div>
        </div>
        {clashes.length > 0 && (
          <div className="border border-red-400 bg-red-50 rounded-md p-3 mt-2">
            <div className="flex items-center gap-2 text-red-700 font-medium text-sm mb-1">
              <AlertCircle className="w-4 h-4" /> Clashes detected
            </div>
            <ul className="list-disc pl-5 text-sm text-red-700 space-y-1">
              {clashes.map((c, i) => (<li key={i}>{c}</li>))}
            </ul>
            <div className="text-xs text-red-600 mt-2">Check "Override clash detection" to save anyway, or change the slot fields above and retry.</div>
          </div>
        )}
        <DialogFooter className="flex gap-2">
          {onDelete && <Button variant="destructive" onClick={onDelete}><Trash2 className="w-4 h-4 mr-1" /> Delete</Button>}
          <Button onClick={handleSave} disabled={busy}>
            {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {slot ? "Save" : "Add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Daily panel ──────────────────────────────────────────────────────────
function DailyPanel() {
  const batches = useBatches()
  const [batchId, setBatchId] = useState<string>("")
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [slots, setSlots] = useState<any[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!batchId) return
    setLoading(true)
    api.get<{ rows: any[] }>(`/api/v1/coaching/timetables?batchId=${batchId}&limit=10`).then(async (r) => {
      const tts = r.rows || []
      if (tts.length === 0) { setSlots([]); return }
      const slotRes = await api.get<{ slots: any[] }>(`/api/v1/coaching/timetables/${tts[0].id}/slots`)
      // Filter to slots on this date
      const targetDate = new Date(date)
      const targetDayIdx = (targetDate.getUTCDay() + 6) % 7  // Mon=0
      const filtered = (slotRes.slots || []).filter((s) => {
        if (s.specificDate) return new Date(s.specificDate).toISOString().slice(0, 10) === date
        // Recurring — match dayOfWeek (JS getDay: 0=Sun)
        const dow = s.dayOfWeek === 0 ? 6 : s.dayOfWeek - 1
        return dow === targetDayIdx
      })
      setSlots(filtered)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [batchId, date])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <Select value={batchId || "none"} onValueChange={(v) => setBatchId(v === "none" ? "" : v)}>
          <SelectTrigger className="w-56"><SelectValue placeholder="Select batch" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No batch</SelectItem>
            {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} — {b.course}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : !batchId ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">Select a batch + date.</CardContent></Card>
      ) : slots.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No slots on {date}.</CardContent></Card>
      ) : (
        <Card>
          <CardHeader><CardTitle>{date} — {slots.length} slot(s)</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-y-auto max-h-[500px]">
              {slots.map((s) => (
                <div key={s.id} className="flex items-center justify-between p-3 border-b">
                  <div>
                    <p className="font-semibold">{s.startTime} - {s.endTime} • {s.subject}</p>
                    <p className="text-sm text-muted-foreground">{s.faculty?.name || "No faculty"} • {s.slotType}</p>
                  </div>
                  {s.roomId && <Badge>Room: {s.roomId}</Badge>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

// ─── Agenda panel ──────────────────────────────────────────────────────────
function AgendaPanel() {
  const batches = useBatches()
  const [batchId, setBatchId] = useState<string>("")
  const [slots, setSlots] = useState<any[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!batchId) return
    setLoading(true)
    api.get<{ rows: any[] }>(`/api/v1/coaching/timetables?batchId=${batchId}&limit=10`).then(async (r) => {
      const tts = r.rows || []
      if (tts.length === 0) { setSlots([]); return }
      const slotRes = await api.get<{ slots: any[] }>(`/api/v1/coaching/timetables/${tts[0].id}/slots`)
      // Sort: recurring first by dayOfWeek + startTime; one-off by date
      const sorted = (slotRes.slots || []).slice().sort((a, b) => {
        const aKey = (a.dayOfWeek ?? 7) + (a.specificDate ? 100 : 0)
        const bKey = (b.dayOfWeek ?? 7) + (b.specificDate ? 100 : 0)
        if (aKey !== bKey) return aKey - bKey
        return a.startTime.localeCompare(b.startTime)
      })
      setSlots(sorted)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [batchId])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Select value={batchId || "none"} onValueChange={(v) => setBatchId(v === "none" ? "" : v)}>
          <SelectTrigger className="w-56"><SelectValue placeholder="Select batch" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No batch</SelectItem>
            {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} — {b.course}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : !batchId ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">Select a batch.</CardContent></Card>
      ) : slots.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No slots.</CardContent></Card>
      ) : (
        <Card>
          <CardHeader><CardTitle>All slots ({slots.length})</CardTitle></CardHeader>
          <CardContent className="p-0">
            <div className="overflow-y-auto max-h-[500px]">
              {slots.map((s) => (
                <div key={s.id} className="flex items-center justify-between p-3 border-b">
                  <div>
                    <p className="font-semibold">{s.startTime} - {s.endTime} • {s.subject}</p>
                    <p className="text-sm text-muted-foreground">{s.faculty?.name || "No faculty"} • {s.slotType}</p>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    {s.specificDate ? `One-off: ${s.specificDate.slice(0, 10)}` : `Weekly day ${s.dayOfWeek}`}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
