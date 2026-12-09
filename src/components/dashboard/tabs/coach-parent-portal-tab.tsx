"use client"

// src/components/dashboard/tabs/coach-parent-portal-tab.tsx
//
// Phase 3 — Coaching ERP AI Edge
// Parent-portal tab — two states:
//   1. Not logged in: OTP login screen (phone → send OTP → verify → JWT)
//   2. Logged in: read-only view of child's attendance / fees / results / doubts
//      + "Raise New Doubt" dialog.
//
// Uses raw `fetch` with Authorization: Bearer <jwt> because the shared `api`
// client uses cookies (for the dashboard user, not the parent).
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 UI tabs)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.4.2

import { useEffect, useState } from "react"
import {
  Phone, KeyRound, LogOut, Loader2, Calendar, IndianRupee, FileText,
  MessageSquare, Plus, Download, ExternalLink, User, Megaphone,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { toast } from "sonner"

const SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology", "English", "GK"]
const JWT_KEY = "parent_jwt"
const TENANT_KEY = "parent_tenant_id"

// ─── fetch helper that injects the parent JWT ────────────────────────────────
async function parentFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const jwt = typeof window !== "undefined" ? localStorage.getItem(JWT_KEY) : null
  if (!jwt) throw new Error("Not authenticated as parent")
  const headers = new Headers(opts.headers || {})
  headers.set("Authorization", `Bearer ${jwt}`)
  headers.set("Content-Type", "application/json")
  const res = await fetch(path, { ...opts, headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`)
  return data as T
}

// ─── Main component ───────────────────────────────────────────────────────────
export function CoachParentPortalTab() {
  const [jwt, setJwt] = useState<string | null>(null)
  const [tenantId, setTenantId] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
    setJwt(localStorage.getItem(JWT_KEY))
    setTenantId(localStorage.getItem(TENANT_KEY))
  }, [])

  if (!mounted) return null

  if (!jwt) {
    return <OtpLogin onLogin={(newJwt, newTenantId) => {
      localStorage.setItem(JWT_KEY, newJwt)
      if (newTenantId) localStorage.setItem(TENANT_KEY, newTenantId)
      setJwt(newJwt)
      setTenantId(newTenantId)
    }} />
  }

  return <ParentDashboard jwt={jwt} tenantId={tenantId} onLogout={() => {
    localStorage.removeItem(JWT_KEY)
    setJwt(null)
  }} />
}

// ─── OTP Login ────────────────────────────────────────────────────────────────
function OtpLogin({ onLogin }: { onLogin: (jwt: string, tenantId?: string) => void }) {
  const [step, setStep] = useState<"phone" | "otp">("phone")
  const [tenantId, setTenantId] = useState("")
  const [parentPhone, setParentPhone] = useState("")
  const [otpCode, setOtpCode] = useState("")
  const [busy, setBusy] = useState(false)

  const handleSend = async () => {
    if (!tenantId) return toast.error("Tenant ID required")
    if (!parentPhone) return toast.error("Parent phone required")
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/coaching/parent-otp/send?tenantId=${encodeURIComponent(tenantId)}&parentPhone=${encodeURIComponent(parentPhone)}`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      toast.success(data.dev ? "OTP sent (dev mode — check server logs)" : "OTP sent via WhatsApp")
      setStep("otp")
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
  }

  const handleVerify = async () => {
    if (!otpCode || otpCode.length !== 6) return toast.error("OTP must be 6 digits")
    setBusy(true)
    try {
      const res = await fetch("/api/v1/coaching/parent-otp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId, parentPhone, otpCode }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      toast.success("Logged in")
      onLogin(data.jwt, tenantId)
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
  }

  return (
    <Card className="max-w-md mx-auto mt-8">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><User className="w-5 h-5" /> Parent Portal Login</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {step === "phone" && (
          <>
            <div className="space-y-2">
              <Label>Tenant ID</Label>
              <Input value={tenantId} onChange={(e) => setTenantId(e.target.value)} placeholder="Your coaching institute ID" />
            </div>
            <div className="space-y-2">
              <Label>Parent Phone (WhatsApp)</Label>
              <Input value={parentPhone} onChange={(e) => setParentPhone(e.target.value)} placeholder="+91 98220 11223" />
            </div>
            <Button onClick={handleSend} disabled={busy} className="w-full">
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Phone className="w-4 h-4 mr-2" />}
              Send OTP
            </Button>
          </>
        )}
        {step === "otp" && (
          <>
            <p className="text-sm text-muted-foreground">Enter the 6-digit code sent to {parentPhone} via WhatsApp.</p>
            <div className="space-y-2">
              <Label>OTP Code</Label>
              <Input value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" maxLength={6} className="text-lg tracking-widest" />
            </div>
            <Button onClick={handleVerify} disabled={busy} className="w-full">
              {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <KeyRound className="w-4 h-4 mr-2" />}
              Verify & Login
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => setStep("phone")} disabled={busy}>Back</Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}

// ─── Parent Dashboard (logged in) ──────────────────────────────────────────
function ParentDashboard({ jwt, tenantId, onLogout }: { jwt: string; tenantId: string | null; onLogout: () => void }) {
  const [me, setMe] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7))
  const [attendance, setAttendance] = useState<any>(null)
  const [fees, setFees] = useState<any[]>([])
  const [results, setResults] = useState<any[]>([])
  const [doubts, setDoubts] = useState<any[]>([])
  const [broadcasts, setBroadcasts] = useState<any[]>([])
  const [raiseOpen, setRaiseOpen] = useState(false)

  useEffect(() => {
    parentFetch<any>("/api/v1/coaching/parent-portal/me").then((r) => setMe(r)).catch(() => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!me) return
    parentFetch<any>(`/api/v1/coaching/parent-portal/attendance?month=${month}`).then(setAttendance).catch(() => {})
    parentFetch<{ fees: any[] }>("/api/v1/coaching/parent-portal/fees").then((r) => setFees(r.fees || [])).catch(() => {})
    parentFetch<{ results: any[] }>("/api/v1/coaching/parent-portal/results").then((r) => setResults(r.results || [])).catch(() => {})
    parentFetch<{ doubts: any[] }>("/api/v1/coaching/parent-portal/doubts").then((r) => setDoubts(r.doubts || [])).catch(() => {})
    parentFetch<{ broadcasts: any[] }>("/api/v1/coaching/parent-portal/broadcasts").then((r) => setBroadcasts(r.broadcasts || [])).catch(() => {})
  }, [me, month])

  if (loading) return <div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
  if (!me) return <p className="text-sm text-muted-foreground">Failed to load child info.</p>

  const child = me.child

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Welcome, {child.parentName || "Parent"}</h2>
            <p className="text-sm text-muted-foreground">Child: <b>{child.name}</b> · {child.courseName || "—"} · {child.batch?.name || "—"}</p>
          </div>
          <Button variant="outline" size="sm" onClick={onLogout}><LogOut className="w-4 h-4 mr-1" /> Logout</Button>
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Attendance */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm"><Calendar className="w-4 h-4" /> Attendance — {month}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2 mb-3">
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-40" />
            </div>
            {attendance ? (
              <div className="space-y-2 text-sm">
                <div className="flex justify-between"><span>Present:</span> <Badge className="bg-emerald-100 text-emerald-700">{attendance.present}</Badge></div>
                <div className="flex justify-between"><span>Absent:</span> <Badge className="bg-red-100 text-red-700">{attendance.absent}</Badge></div>
                <div className="flex justify-between"><span>Late:</span> <Badge className="bg-amber-100 text-amber-700">{attendance.late}</Badge></div>
                <div className="flex justify-between"><span>Excused:</span> <Badge className="bg-gray-100">{attendance.excused}</Badge></div>
                <div className="flex justify-between pt-2 border-t"><span className="font-semibold">Attendance %:</span> <b>{attendance.attendancePercent}%</b></div>
              </div>
            ) : <p className="text-sm text-muted-foreground">Loading…</p>}
          </CardContent>
        </Card>

        {/* Fees */}
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-sm"><IndianRupee className="w-4 h-4" /> Fees</CardTitle></CardHeader>
          <CardContent>
            {fees.length === 0 ? <p className="text-sm text-muted-foreground">No fee records.</p> : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {fees.map((f) => (
                  <div key={f.id} className="flex items-center justify-between p-2 rounded border">
                    <div className="text-sm">
                      <div>Installment #{f.installmentNumber} — ₹{f.totalAmount}</div>
                      <div className="text-xs text-muted-foreground">Due: {f.dueDate ? new Date(f.dueDate).toLocaleDateString() : "—"}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge className={f.status === "paid" ? "bg-emerald-100 text-emerald-700" : f.status === "pending" ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700"}>{f.status}</Badge>
                      {f.payLink && (f.status === "pending" || f.status === "overdue") && (
                        <Button size="sm" variant="outline" onClick={() => window.open(f.payLink, "_blank")}>
                          Pay Now <ExternalLink className="w-3 h-3 ml-1" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Results */}
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-sm"><FileText className="w-4 h-4" /> Results</CardTitle></CardHeader>
          <CardContent>
            {results.length === 0 ? <p className="text-sm text-muted-foreground">No published results yet.</p> : (
              <div className="space-y-2">
                {results.map((r) => (
                  <div key={r.id} className="p-3 rounded border">
                    <div className="flex items-center justify-between">
                      <div className="font-medium text-sm">{r.academicYear} — {r.term}</div>
                      {r.pdfUrl && <Button size="sm" variant="outline" onClick={() => window.open(r.pdfUrl, "_blank")}><Download className="w-3 h-3 mr-1" /> PDF</Button>}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">Total: {r.totalMarks}/{r.totalMaxMarks} ({r.percentage}%) · Class Rank: {r.classRank ?? "—"}</div>
                    {r.aiGeneratedNarrative && <div className="text-xs italic mt-1">{r.aiGeneratedNarrative}</div>}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Doubts */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2"><MessageSquare className="w-4 h-4" /> Doubts</span>
              <Button size="sm" onClick={() => setRaiseOpen(true)}><Plus className="w-4 h-4 mr-1" /> Raise New Doubt</Button>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {doubts.length === 0 ? <p className="text-sm text-muted-foreground">No doubts raised yet.</p> : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {doubts.map((d) => (
                  <div key={d.id} className="p-2 rounded border text-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{d.subject}</span>
                      <Badge className="text-xs bg-gray-100">{d.status}</Badge>
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">{d.question}</div>
                    {d.aiAnswer && <div className="text-xs mt-1 bg-emerald-50 p-2 rounded"><b>AI:</b> {d.aiAnswer}</div>}
                    {d.facultyReply && <div className="text-xs mt-1 bg-blue-50 p-2 rounded"><b>Faculty:</b> {d.facultyReply}</div>}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Broadcasts */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm"><Megaphone className="w-4 h-4" /> Broadcasts</CardTitle>
        </CardHeader>
        <CardContent>
          {broadcasts.length === 0 ? <p className="text-sm text-muted-foreground">No broadcasts yet.</p> : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {broadcasts.map((b) => (
                <div key={b.id} className="p-2 rounded border text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{b.title || "(untitled)"}</span>
                    {b.channel && <Badge className="text-xs bg-gray-100 shrink-0">{b.channel}</Badge>}
                  </div>
                  {b.message && (
                    <div className="text-xs text-muted-foreground mt-1 line-clamp-2">{b.message}</div>
                  )}
                  <div className="text-xs text-muted-foreground mt-1">
                    {b.sentAt ? new Date(b.sentAt).toLocaleString() : (b.createdAt ? new Date(b.createdAt).toLocaleString() : "—")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <RaiseDoubtDialog open={raiseOpen} onOpenChange={setRaiseOpen} onRaised={() => {
        parentFetch<{ doubts: any[] }>("/api/v1/coaching/parent-portal/doubts").then((r) => setDoubts(r.doubts || [])).catch(() => {})
      }} />
    </div>
  )
}

// ─── Raise Doubt Dialog ──────────────────────────────────────────────────────
function RaiseDoubtDialog({ open, onOpenChange, onRaised }: { open: boolean; onOpenChange: (o: boolean) => void; onRaised: () => void }) {
  const [subject, setSubject] = useState("")
  const [question, setQuestion] = useState("")
  const [busy, setBusy] = useState(false)

  const handleRaise = async () => {
    if (!question.trim()) return toast.error("Question is required")
    setBusy(true)
    try {
      await parentFetch("/api/v1/coaching/parent-portal/doubt", {
        method: "POST",
        body: JSON.stringify({ subject: subject || undefined, question }),
      })
      toast.success("Doubt raised — AI will respond shortly")
      setQuestion("")
      setSubject("")
      onOpenChange(false)
      onRaised()
    } catch (e: any) { toast.error(e.message) } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Raise New Doubt</DialogTitle>
          <DialogDescription>Ask a question — our AI will answer using textbook excerpts + escalate to faculty if needed.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Subject (optional — auto-detected)</Label>
            <Select value={subject} onValueChange={setSubject}>
              <SelectTrigger><SelectValue placeholder="Auto-detect" /></SelectTrigger>
              <SelectContent>
                {SUBJECTS.map((s) => (<SelectItem key={s} value={s}>{s}</SelectItem>))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Question</Label>
            <Textarea rows={4} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="e.g. What is the formula for the kinetic energy of a rotating body?" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleRaise} disabled={busy}>{busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null} Submit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
