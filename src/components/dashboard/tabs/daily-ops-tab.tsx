"use client"

import { useEffect, useState, useCallback } from "react"
import {
  CheckSquare, ListTodo, Users, Clock, TrendingUp, IndianRupee, Sparkles,
  Zap, Plus, CheckCircle2, Circle, Calendar, X, Send, UserPlus,
  ShieldCheck, Sun, Moon, Package, Megaphone,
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
import { Progress } from "@/components/ui/progress"
import { Checkbox } from "@/components/ui/checkbox"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Types ──────────────────────────────────────────────────────────────────
interface ChecklistItem {
  id: string
  task: string
  category: string
  isCompleted: boolean
  completedAt: string | null
  completedBy: string | null
  isRecurring: boolean
}

interface StaffShift {
  id: string
  staffName: string
  role: string | null
  shiftStart: string
  shiftEnd: string
  status: string
  notes: string | null
}

interface RevenueTarget {
  id: string
  targetAmount: number
  actualAmount: number
  progress: number
  remaining: number
  isAchieved: boolean
  achievedAt: string | null
}

// ─── Constants ──────────────────────────────────────────────────────────────
const CATEGORY_META: Record<string, { label: string; icon: any; color: string }> = {
  opening: { label: "Opening", icon: Sun, color: "bg-amber-100 text-amber-700" },
  operations: { label: "Operations", icon: Package, color: "bg-blue-100 text-blue-700" },
  closing: { label: "Closing", icon: Moon, color: "bg-purple-100 text-purple-700" },
  marketing: { label: "Marketing", icon: Megaphone, color: "bg-pink-100 text-pink-700" },
  general: { label: "General", icon: CheckSquare, color: "bg-gray-100 text-gray-700" },
}

const STAFF_STATUS_META: Record<string, { label: string; color: string }> = {
  scheduled: { label: "Scheduled", color: "bg-blue-100 text-blue-700" },
  present: { label: "Present", color: "bg-green-100 text-green-700" },
  absent: { label: "Absent", color: "bg-red-100 text-red-700" },
  completed: { label: "Completed", color: "bg-gray-200 text-gray-700" },
}

// ─── Main Tab ──────────────────────────────────────────────────────────────────
export function DailyOpsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [checklist, setChecklist] = useState<ChecklistItem[]>([])
  const [shifts, setShifts] = useState<StaffShift[]>([])
  const [revenue, setRevenue] = useState<RevenueTarget | null>(null)
  const [loading, setLoading] = useState(true)
  const [generatingInsight, setGeneratingInsight] = useState(false)
  const [runningProactive, setRunningProactive] = useState(false)

  const loadAll = useCallback(() => {
    setLoading(true)
    // Each call independent — one failure doesn't block the others
    api.get<{ items: ChecklistItem[] }>("/api/v1/ops/checklist").then((d) => setChecklist(d.items || [])).catch(() => {})
    api.get<{ shifts: StaffShift[] }>("/api/v1/ops/staff").then((d) => setShifts(d.shifts || [])).catch(() => {})
    api.get<{ target: RevenueTarget }>("/api/v1/ops/revenue").then((d) => setRevenue(d.target || null)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => { loadAll() }, [loadAll])

  const handleToggle = async (item: ChecklistItem) => {
    // Optimistic update
    setChecklist((prev) => prev.map((i) => i.id === item.id ? { ...i, isCompleted: !i.isCompleted } : i))
    try {
      await api.patch(`/api/v1/ops/checklist/${item.id}`, { isCompleted: !item.isCompleted })
      toast.success(item.isCompleted ? "Marked as pending" : "Task completed")
    } catch (e: any) {
      toast.error(e.message)
      // Roll back
      setChecklist((prev) => prev.map((i) => i.id === item.id ? { ...i, isCompleted: item.isCompleted } : i))
    }
  }

  const handleGenerateInsight = async () => {
    setGeneratingInsight(true)
    try {
      const res = await api.post<{ result: { period: string; content: string } }>("/api/v1/insights", { reportType: "daily" })
      toast.success(`Daily insight generated for ${res.result.period}`)
      onRefresh()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setGeneratingInsight(false)
    }
  }

  const handleRunProactive = async () => {
    setRunningProactive(true)
    try {
      const res = await api.post<{ result: any }>("/api/v1/proactive/run", {
        actions: ["ensure_default_rules", "check_reminders", "send_reminders", "generate_insight"],
      })
      toast.success("Proactive cycle complete — reminders dispatched, insight generated")
      onRefresh()
      loadAll()
      void res
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setRunningProactive(false)
    }
  }

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading daily operations…</div>

  const today = new Date()
  const todayStr = today.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })
  const completed = checklist.filter((i) => i.isCompleted).length
  const pending = checklist.length - completed
  const presentStaff = shifts.filter((s) => s.status === "present").length

  // Group checklist by category
  const groupedChecklist = Object.keys(CATEGORY_META).map((cat) => ({
    category: cat,
    items: checklist.filter((i) => i.category === cat),
  })).filter((g) => g.items.length > 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <CheckSquare className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Daily Operations — {todayStr}</div>
              <div className="text-sm text-muted-foreground">Today's checklist, staff schedule and revenue target. The AI handles recurring tasks on autopilot.</div>
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            <Button onClick={handleGenerateInsight} disabled={generatingInsight} variant="outline">
              <Sparkles className={cn("w-4 h-4 mr-2", generatingInsight && "animate-pulse")} />
              {generatingInsight ? "Generating…" : "Generate Today's Insight"}
            </Button>
            <Button onClick={handleRunProactive} disabled={runningProactive} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              <Zap className={cn("w-4 h-4 mr-2", runningProactive && "animate-pulse")} />
              {runningProactive ? "Running…" : "Run Proactive Check"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Tasks Completed" value={`${completed} / ${checklist.length}`} icon={CheckCircle2} accent={pending === 0} />
        <StatCard label="Pending Tasks" value={pending} icon={ListTodo} />
        <StatCard label="Staff On Duty" value={presentStaff} icon={Users} />
        <StatCard label="Revenue Today" value={revenue ? `₹${Math.round(revenue.actualAmount).toLocaleString("en-IN")}` : "—"} icon={IndianRupee} />
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Daily Checklist */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <ListTodo className="w-4 h-4" /> Daily Checklist
            </CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="text-[10px]">{completed} done</Badge>
              <Badge variant="outline" className="text-[10px]">{pending} pending</Badge>
              <NewTaskDialog onSaved={loadAll} />
            </div>
          </CardHeader>
          <CardContent>
            {checklist.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-8">
                <ListTodo className="w-8 h-8 mx-auto mb-2 opacity-50" />
                No tasks yet for today. Add recurring tasks like "Open shop", "Check inventory", "Send daily special".
              </div>
            ) : (
              <div className="space-y-4 max-h-[480px] overflow-y-auto scroll-thin pr-1">
                {groupedChecklist.map(({ category, items }) => {
                  const meta = CATEGORY_META[category] || CATEGORY_META.general
                  const Icon = meta.icon
                  return (
                    <div key={category} className="space-y-1.5">
                      <div className="flex items-center gap-2 sticky top-0 bg-background/95 backdrop-blur py-1">
                        <div className={cn("flex items-center justify-center w-6 h-6 rounded-md", meta.color)}>
                          <Icon className="w-3 h-3" />
                        </div>
                        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{meta.label}</span>
                        <span className="text-[10px] text-muted-foreground">({items.filter((i) => i.isCompleted).length}/{items.length})</span>
                      </div>
                      {items.map((item) => (
                        <label key={item.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-accent/50 cursor-pointer transition-colors">
                          <Checkbox
                            checked={item.isCompleted}
                            onCheckedChange={() => handleToggle(item)}
                          />
                          <span className={cn("text-sm flex-1", item.isCompleted && "line-through text-muted-foreground")}>
                            {item.task}
                          </span>
                          {item.isRecurring && (
                            <Badge variant="outline" className="text-[10px] text-[10px]"><Calendar className="w-3 h-3 mr-1" />Daily</Badge>
                          )}
                          {item.completedBy === "ai" && (
                            <Badge className="text-[10px] bg-brand/10 text-brand"><Sparkles className="w-3 h-3 mr-1" />AI</Badge>
                          )}
                        </label>
                      ))}
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right column: Revenue target + Staff schedule preview */}
        <div className="space-y-6">
          {/* Revenue Target Card */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <TrendingUp className="w-4 h-4" /> Revenue Target
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {revenue ? (
                <>
                  <div className="flex items-baseline justify-between">
                    <div>
                      <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Actual</div>
                      <div className="text-2xl font-bold">₹{Math.round(revenue.actualAmount).toLocaleString("en-IN")}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-muted-foreground uppercase tracking-wide">Target</div>
                      <div className="text-lg font-medium text-muted-foreground">₹{Math.round(revenue.targetAmount).toLocaleString("en-IN")}</div>
                    </div>
                  </div>
                  <div>
                    <Progress
                      value={revenue.progress}
                      className={cn("h-2", revenue.isAchieved && "[&>div]:bg-green-500")}
                    />
                    <div className="flex justify-between text-[11px] text-muted-foreground mt-1">
                      <span>{revenue.progress}% of target</span>
                      <span>{revenue.isAchieved ? "Achieved!" : `₹${Math.round(revenue.remaining).toLocaleString("en-IN")} to go`}</span>
                    </div>
                  </div>
                  <RevenueEditDialog current={revenue} onSaved={loadAll} />
                </>
              ) : (
                <div className="text-sm text-muted-foreground text-center py-4">
                  Loading revenue target…
                </div>
              )}
            </CardContent>
          </Card>

          {/* Staff Schedule Card */}
          <Card>
            <CardHeader className="pb-3 flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="w-4 h-4" /> Today's Staff
              </CardTitle>
              <NewShiftDialog onSaved={loadAll} />
            </CardHeader>
            <CardContent className="space-y-2 max-h-72 overflow-y-auto scroll-thin">
              {shifts.length === 0 ? (
                <div className="text-sm text-muted-foreground text-center py-4">
                  No staff scheduled today.
                </div>
              ) : (
                shifts.map((s) => {
                  const meta = STAFF_STATUS_META[s.status] || STAFF_STATUS_META.scheduled
                  const startTime = new Date(s.shiftStart).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
                  const endTime = new Date(s.shiftEnd).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
                  return (
                    <div key={s.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-accent/50 transition-colors">
                      <div className="flex items-center justify-center w-8 h-8 rounded-full bg-secondary text-xs font-medium">
                        {s.staffName.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{s.staffName}</div>
                        <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {startTime} – {endTime}
                          {s.role && <span className="opacity-70">· {s.role}</span>}
                        </div>
                      </div>
                      <Badge className={cn("text-[10px]", meta.color)}>{meta.label}</Badge>
                    </div>
                  )
                })
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}

// ─── New Task Dialog ─────────────────────────────────────────────────────────
function NewTaskDialog({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [task, setTask] = useState("")
  const [category, setCategory] = useState("general")
  const [isRecurring, setIsRecurring] = useState(true)
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!task.trim()) return toast.error("Task description is required")
    setSaving(true)
    try {
      await api.post("/api/v1/ops/checklist", { task, category, isRecurring })
      toast.success("Task added to today's checklist")
      setTask("")
      setOpen(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><Plus className="w-4 h-4 mr-1" /> Add Task</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Daily Task</DialogTitle>
          <DialogDescription>Add a task to today's checklist. Toggle recurring to auto-add it every day.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="task">Task description</Label>
            <Input id="task" value={task} onChange={(e) => setTask(e.target.value)} placeholder="e.g. Send daily special broadcast" />
          </div>
          <div>
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(CATEGORY_META).map(([k, v]) => (
                  <SelectItem key={k} value={k}>{v.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <div className="text-sm font-medium">Recurring daily</div>
              <div className="text-xs text-muted-foreground">Auto-add this task every day.</div>
            </div>
            <Switch checked={isRecurring} onCheckedChange={setIsRecurring} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Adding…" : "Add Task"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── New Shift Dialog ───────────────────────────────────────────────────────
function NewShiftDialog({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [staffName, setStaffName] = useState("")
  const [role, setRole] = useState("")
  const [shiftStart, setShiftStart] = useState("09:00")
  const [shiftEnd, setShiftEnd] = useState("17:00")
  const [status, setStatus] = useState("scheduled")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!staffName.trim()) return toast.error("Staff name is required")
    if (!shiftStart || !shiftEnd) return toast.error("Shift start and end times are required")
    setSaving(true)
    try {
      const today = new Date().toISOString().slice(0, 10)
      await api.post("/api/v1/ops/staff", {
        staffName,
        role: role || undefined,
        shiftStart: `${today}T${shiftStart}:00`,
        shiftEnd: `${today}T${shiftEnd}:00`,
        status,
        notes: notes || undefined,
      })
      toast.success("Shift scheduled for today")
      setStaffName(""); setRole(""); setNotes("")
      setOpen(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><UserPlus className="w-4 h-4 mr-1" /> Add Shift</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Schedule Staff Shift</DialogTitle>
          <DialogDescription>Add a staff member's shift for today.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="staffName">Staff name</Label>
            <Input id="staffName" value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="e.g. Ramesh Kumar" />
          </div>
          <div>
            <Label htmlFor="role">Role (optional)</Label>
            <Input id="role" value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Chef, Cashier, Stylist" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="shiftStart">Shift start</Label>
              <Input id="shiftStart" type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="shiftEnd">Shift end</Label>
              <Input id="shiftEnd" type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} />
            </div>
          </div>
          <div>
            <Label>Status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(STAFF_STATUS_META).map(([k, v]) => (
                  <SelectItem key={k} value={k}>{v.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="notes">Notes (optional)</Label>
            <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Covering afternoon shift" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Scheduling…" : "Schedule Shift"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Revenue Edit Dialog ────────────────────────────────────────────────────
function RevenueEditDialog({ current, onSaved }: { current: RevenueTarget; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [targetAmount, setTargetAmount] = useState(current.targetAmount.toString())
  const [actualAmount, setActualAmount] = useState(current.actualAmount.toString())
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    const target = Number(targetAmount)
    const actual = Number(actualAmount)
    if (isNaN(target) || target < 0) return toast.error("Invalid target amount")
    if (isNaN(actual) || actual < 0) return toast.error("Invalid actual amount")
    setSaving(true)
    try {
      await api.post("/api/v1/ops/revenue", { targetAmount: target, actualAmount: actual })
      toast.success("Revenue target updated")
      setOpen(false)
      onSaved()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="w-full">
          <IndianRupee className="w-4 h-4 mr-1" /> Edit Target
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Today's Revenue Target</DialogTitle>
          <DialogDescription>Set the daily target and (optionally) override the actual amount. Auto-tallies from OrderEvents.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label htmlFor="target">Daily target (₹)</Label>
            <Input id="target" type="number" value={targetAmount} onChange={(e) => setTargetAmount(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="actual">Actual today (₹)</Label>
            <Input id="actual" type="number" value={actualAmount} onChange={(e) => setActualAmount(e.target.value)} />
            <p className="text-[10px] text-muted-foreground mt-1">Auto-syncs from sales — override only for cash adjustments.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
