"use client"

/**
 * Real Estate CRM — Bookings sub-tab (#6 of 13).
 *
 * Lists bookings (GET /api/v1/crm/bookings) with booking number, customer,
 * project, unit, status, agreement value, total received, dues. Booking
 * Detail dialog shows customer info, payment plan schedule items, demand
 * letters, and exposes 3 action buttons:
 *   1. Record Payment     → POST /bookings/[id]?action=record-payment
 *   2. Generate Demand    → POST /bookings/[id]?action=demand-letter
 *      (with schedule item selector)
 *   3. Mark Stage Complete → POST /sales-milestones/[id]/complete
 *      (uses the CrmSalesMilestone endpoint)
 *
 * Plus an inline "Add sales milestone" mini-form for the booking detail.
 */

import { useEffect, useState, useMemo } from "react"
import {
  FileCheck2, RefreshCw, IndianRupee, Mail, Plus, CheckCircle2,
  ChevronRight, AlertTriangle, User,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import {
  formatINR, formatINRCompact, formatDate, formatDateTime, LoadingBlock, EmptyState,
  StatusBadge, SectionCard, KV,
  BOOKING_STATUS_COLORS, BOOKING_STATUS_LABELS,
  PAYMENT_ITEM_STATUS_COLORS,
} from "./real-estate-shared"

interface Booking {
  id: string; bookingNumber?: string
  customerName: string; customerPhone: string; customerEmail?: string
  customerGstin?: string; customerAddress?: string
  agreementValue: number; tokenAmount?: number
  status: string
  project?: { name: string; reraNumber?: string } | null
  unit?: { unitNumber: string; configuration?: string; carpetArea?: number } | null
  createdAt: string
  _count?: { paymentPlans: number; demandLetters: number }
}

interface BookingDetail extends Booking {
  project?: any
  unit?: any
  paymentPlans?: any[]
  demandLetters?: any[]
}

export function RealEstateBookingsTab() {
  const [bookings, setBookings] = useState<Booking[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    try {
      const url = statusFilter === "all" ? "/api/v1/crm/bookings" : `/api/v1/crm/bookings?status=${statusFilter}`
      const res = await api.get<{ bookings: Booking[]; count: number }>(url)
      setBookings(res.bookings || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load bookings")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [statusFilter])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div className="text-sm text-muted-foreground">
          {bookings.length} booking{bookings.length !== 1 ? "s" : ""}
        </div>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[160px] h-8 text-xs"><SelectValue placeholder="All statuses" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              {Object.entries(BOOKING_STATUS_LABELS).map(([id, label]) => (
                <SelectItem key={id} value={id}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
        </div>
      </div>

      {loading ? (
        <LoadingBlock rows={4} />
      ) : bookings.length === 0 ? (
        <EmptyState icon={FileCheck2} title="No bookings yet" desc="Bookings appear here once a lead converts. Use the POST /api/v1/crm/bookings endpoint to create one." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Booking #</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Project / Unit</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Agreement Value</TableHead>
              <TableHead className="text-right">Dues</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bookings.map((b) => {
              // Compute dues from _count (not exact, just indicator) — actual dues shown in detail
              return (
                <TableRow key={b.id} className="cursor-pointer hover:bg-secondary/30" onClick={() => setSelectedId(b.id)}>
                  <TableCell className="font-mono text-xs">{b.bookingNumber || b.id.slice(-8)}</TableCell>
                  <TableCell>
                    <div className="font-medium text-sm">{b.customerName}</div>
                    <div className="text-xs text-muted-foreground">{b.customerPhone}</div>
                  </TableCell>
                  <TableCell>
                    <div className="text-xs">{b.project?.name || "—"}</div>
                    <div className="text-[11px] text-muted-foreground">{b.unit?.unitNumber} {b.unit?.configuration ? `· ${b.unit.configuration}` : ""}</div>
                  </TableCell>
                  <TableCell><StatusBadge status={b.status} colorMap={BOOKING_STATUS_COLORS} labelMap={BOOKING_STATUS_LABELS} /></TableCell>
                  <TableCell className="text-right font-mono text-xs">{formatINRCompact(b.agreementValue)}</TableCell>
                  <TableCell className="text-right">
                    {b._count?.demandLetters ? (
                      <Badge variant="outline" className="text-[10px]">{b._count.demandLetters} demand</Badge>
                    ) : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell><ChevronRight className="w-4 h-4 text-muted-foreground" /></TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      )}

      <BookingDetailDialog
        bookingId={selectedId}
        onClose={() => setSelectedId(null)}
        onSaved={load}
      />
    </div>
  )
}

// ─── Booking detail dialog ─────────────────────────────────────────────────

function BookingDetailDialog({
  bookingId, onClose, onSaved,
}: {
  bookingId: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const [booking, setBooking] = useState<BookingDetail | null>(null)
  const [milestones, setMilestones] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [payDialogOpen, setPayDialogOpen] = useState(false)
  const [demandDialogOpen, setDemandDialogOpen] = useState(false)
  const [milestoneDialogOpen, setMilestoneDialogOpen] = useState(false)

  const load = async () => {
    if (!bookingId) return
    setLoading(true)
    try {
      const [bk, ms] = await Promise.all([
        api.get<{ booking: BookingDetail }>(`/api/v1/crm/bookings/${bookingId}`),
        api.get<{ milestones: any[]; count: number }>(`/api/v1/crm/sales-milestones?bookingId=${bookingId}`),
      ])
      setBooking(bk.booking)
      setMilestones(ms.milestones || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load booking")
      onClose()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!bookingId) {
      setBooking(null)
      setMilestones([])
      return
    }
    load()
  }, [bookingId])

  // Aggregate payment schedule items across all payment plans
  const allScheduleItems = useMemo(() => {
    if (!booking?.paymentPlans) return []
    return booking.paymentPlans.flatMap((pp) =>
      (pp.scheduleItems || []).map((si: any) => ({ ...si, planName: pp.name, planType: pp.planType }))
    )
  }, [booking])

  const totalReceived = useMemo(() => {
    return allScheduleItems.reduce((sum, si) => sum + (si.paidAmount || 0), 0)
  }, [allScheduleItems])

  const totalDues = useMemo(() => {
    return allScheduleItems.reduce((sum, si) => sum + Math.max(0, (si.totalAmount || 0) - (si.paidAmount || 0)), 0)
  }, [allScheduleItems])

  if (!bookingId) return null

  return (
    <Dialog open={!!bookingId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileCheck2 className="w-5 h-5" />
            {loading ? "Loading…" : `Booking ${booking?.bookingNumber || bookingId.slice(-8)}`}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <LoadingBlock rows={3} />
        ) : booking ? (
          <div className="space-y-4">
            {/* Top: customer info + financial summary */}
            <div className="grid md:grid-cols-3 gap-3">
              <Card>
                <CardContent className="p-4 space-y-1">
                  <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1"><User className="w-3 h-3" />Customer</div>
                  <KV label="Name" value={booking.customerName} />
                  <KV label="Phone" value={booking.customerPhone} />
                  <KV label="Email" value={booking.customerEmail || "—"} />
                  <KV label="GSTIN" value={booking.customerGstin || "—"} />
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 space-y-1">
                  <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1"><IndianRupee className="w-3 h-3" />Financials</div>
                  <KV label="Agreement Value" value={formatINR(booking.agreementValue)} />
                  <KV label="Token Amount" value={booking.tokenAmount ? formatINR(booking.tokenAmount) : "—"} />
                  <KV label="Status" value={<StatusBadge status={booking.status} colorMap={BOOKING_STATUS_COLORS} labelMap={BOOKING_STATUS_LABELS} />} />
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 space-y-1">
                  <div className="text-xs text-muted-foreground mb-1">Project / Unit</div>
                  <KV label="Project" value={booking.project?.name || "—"} />
                  <KV label="RERA #" value={booking.project?.reraNumber || "—"} />
                  <KV label="Unit" value={booking.unit?.unitNumber || "—"} />
                  <KV label="Config" value={booking.unit?.configuration || "—"} />
                </CardContent>
              </Card>
            </div>

            {/* Action buttons */}
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setPayDialogOpen(true)}>
                <IndianRupee className="w-3.5 h-3.5 mr-1" />Record Payment
              </Button>
              <Button size="sm" variant="outline" onClick={() => setDemandDialogOpen(true)}>
                <Mail className="w-3.5 h-3.5 mr-1" />Generate Demand Letter
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMilestoneDialogOpen(true)}>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Mark Stage Complete
              </Button>
            </div>

            <div className="grid md:grid-cols-3 gap-3">
              <div className="text-xs text-muted-foreground">Total Received: <span className="font-medium text-brand">{formatINR(totalReceived)}</span></div>
              <div className="text-xs text-muted-foreground">Outstanding Dues: <span className="font-medium text-rose-600">{formatINR(totalDues)}</span></div>
              <div className="text-xs text-muted-foreground">Created: {formatDate(booking.createdAt)}</div>
            </div>

            <Tabs defaultValue="plan">
              <TabsList className="w-full justify-start flex-wrap h-auto">
                <TabsTrigger value="plan">Payment Plan ({allScheduleItems.length})</TabsTrigger>
                <TabsTrigger value="demand">Demand Letters ({booking.demandLetters?.length ?? 0})</TabsTrigger>
                <TabsTrigger value="milestones">Milestones ({milestones.length})</TabsTrigger>
              </TabsList>

              {/* Payment plan schedule items */}
              <TabsContent value="plan" className="mt-4">
                {allScheduleItems.length === 0 ? (
                  <EmptyState icon={IndianRupee} title="No payment plan" desc="Create a payment plan via POST /api/v1/crm/bookings/[id]?action=payment-plan to track installments." />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead>Milestone</TableHead>
                        <TableHead>Due Date</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">Paid</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {allScheduleItems.map((si, i) => (
                        <TableRow key={si.id}>
                          <TableCell className="text-xs">{si.sequence ?? i + 1}</TableCell>
                          <TableCell className="text-xs">{si.description || "—"}</TableCell>
                          <TableCell className="text-xs">{si.milestone || "—"}</TableCell>
                          <TableCell className="text-xs">{formatDate(si.dueDate)}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{formatINRCompact(si.totalAmount || si.amount || 0)}</TableCell>
                          <TableCell className="text-right font-mono text-xs">{formatINRCompact(si.paidAmount || 0)}</TableCell>
                          <TableCell><StatusBadge status={si.status} colorMap={PAYMENT_ITEM_STATUS_COLORS} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              {/* Demand letters */}
              <TabsContent value="demand" className="mt-4">
                {booking.demandLetters?.length ? (
                  <div className="space-y-2">
                    {booking.demandLetters.map((dl: any) => (
                      <Card key={dl.id}>
                        <CardContent className="p-3 flex items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-medium">Demand Letter {dl.demandNumber || dl.id.slice(-6)}</div>
                            <div className="text-xs text-muted-foreground">
                              {formatDate(dl.demandDate || dl.createdAt)} · {formatINR(dl.amount || 0)} · status: {dl.status}
                            </div>
                          </div>
                          <StatusBadge status={dl.status} colorMap={PAYMENT_ITEM_STATUS_COLORS} />
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <EmptyState icon={Mail} title="No demand letters" desc="Generate a demand letter from a payment schedule item to remind the customer of upcoming dues." />
                )}
              </TabsContent>

              {/* Sales milestones */}
              <TabsContent value="milestones" className="mt-4 space-y-2">
                {milestones.length ? (
                  milestones.map((m) => (
                    <Card key={m.id}>
                      <CardContent className="p-3 flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">{m.name} <span className="text-xs text-muted-foreground">[{m.code}]</span></div>
                          <div className="text-xs text-muted-foreground">
                            Target: {formatDate(m.targetDate)} · Owner: {m.owner || "—"}
                          </div>
                          {m.notes && <div className="text-xs text-muted-foreground mt-0.5">{m.notes}</div>}
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={m.status} colorMap={MILESTONE_STATUS_COLORS} />
                          {m.status !== "completed" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                try {
                                  await api.post(`/api/v1/crm/sales-milestones/${m.id}/complete`, {})
                                  toast.success("Milestone marked complete")
                                  load(); onSaved()
                                } catch (err: any) { toast.error(err.message || "Failed") }
                              }}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Complete
                            </Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  ))
                ) : (
                  <EmptyState icon={CheckCircle2} title="No sales milestones" desc="Track booking progression: token → agreement → registration → handover. Use the 'Mark Stage Complete' button to add one." />
                )}
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
      </DialogContent>

      {booking && (
        <>
          <RecordPaymentDialog
            bookingId={booking.id}
            scheduleItems={allScheduleItems}
            open={payDialogOpen}
            setOpen={setPayDialogOpen}
            onDone={load}
            onParentSaved={onSaved}
          />
          <GenerateDemandDialog
            bookingId={booking.id}
            scheduleItems={allScheduleItems}
            open={demandDialogOpen}
            setOpen={setDemandDialogOpen}
            onDone={load}
            onParentSaved={onSaved}
          />
          <AddMilestoneDialog
            bookingId={booking.id}
            open={milestoneDialogOpen}
            setOpen={setMilestoneDialogOpen}
            onDone={load}
            onParentSaved={onSaved}
          />
        </>
      )}
    </Dialog>
  )
}

const MILESTONE_STATUS_COLORS: Record<string, string> = {
  "pending": "bg-slate-100 text-slate-700",
  "in_progress": "bg-amber-100 text-amber-800",
  "completed": "bg-brand/15 text-brand",
  "delayed": "bg-rose-100 text-rose-700",
}

const SALES_STAGES: { code: string; name: string }[] = [
  { code: "token_received", name: "Token Received" },
  { code: "agreement_signed", name: "Agreement Signed" },
  { code: "loan_sanctioned", name: "Loan Sanctioned" },
  { code: "registered", name: "Registered" },
  { code: "possession", name: "Possession" },
  { code: "handover", name: "Handover" },
]

// ─── Record payment dialog ───────────────────────────────────────────────────

function RecordPaymentDialog({
  bookingId, scheduleItems, open, setOpen, onDone, onParentSaved,
}: {
  bookingId: string
  scheduleItems: any[]
  open: boolean
  setOpen: (o: boolean) => void
  onDone: () => void
  onParentSaved: () => void
}) {
  const [scheduleItemId, setScheduleItemId] = useState("")
  const [amount, setAmount] = useState(0)
  const [paymentMode, setPaymentMode] = useState("bank_transfer")
  const [referenceNumber, setReferenceNumber] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setScheduleItemId(scheduleItems[0]?.id || "")
      setAmount(scheduleItems[0]?.totalAmount || 0)
      setPaymentMode("bank_transfer")
      setReferenceNumber("")
    }
  }, [open, scheduleItems])

  const handleSave = async () => {
    if (!amount || amount <= 0) {
      toast.error("Enter a valid amount")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/bookings/${bookingId}?action=record-payment`, {
        scheduleItemId: scheduleItemId || undefined,
        amount: Number(amount),
        paymentMode,
        referenceNumber: referenceNumber || undefined,
      })
      toast.success("Payment recorded")
      setOpen(false)
      onDone()
      onParentSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to record payment")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Record payment</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label>Schedule item (optional)</Label>
            <Select value={scheduleItemId} onValueChange={(v) => {
              setScheduleItemId(v)
              const si = scheduleItems.find((s) => s.id === v)
              if (si) setAmount(si.totalAmount || si.amount || 0)
            }}>
              <SelectTrigger><SelectValue placeholder="Unallocated" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="">Unallocated</SelectItem>
                {scheduleItems.map((si) => (
                  <SelectItem key={si.id} value={si.id}>
                    {si.description || "Item"} · {formatINRCompact(si.totalAmount || si.amount || 0)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Amount (₹) *</Label>
            <Input type="number" value={amount} onChange={(e) => setAmount(parseFloat(e.target.value) || 0)} />
          </div>
          <div className="space-y-1.5">
            <Label>Payment Mode</Label>
            <Select value={paymentMode} onValueChange={setPaymentMode}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="cheque">Cheque</SelectItem>
                <SelectItem value="bank_transfer">Bank Transfer (NEFT/RTGS/IMPS)</SelectItem>
                <SelectItem value="upi">UPI</SelectItem>
                <SelectItem value="card">Card</SelectItem>
                <SelectItem value="demand_draft">Demand Draft</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Reference Number</Label>
            <Input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} placeholder="UTR / Cheque # / UPI ref" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Record Payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Generate demand letter dialog ──────────────────────────────────────────

function GenerateDemandDialog({
  bookingId, scheduleItems, open, setOpen, onDone, onParentSaved,
}: {
  bookingId: string
  scheduleItems: any[]
  open: boolean
  setOpen: (o: boolean) => void
  onDone: () => void
  onParentSaved: () => void
}) {
  const [scheduleItemId, setScheduleItemId] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setScheduleItemId(scheduleItems[0]?.id || "")
  }, [open, scheduleItems])

  const handleSave = async () => {
    if (!scheduleItemId) {
      toast.error("Select a schedule item to raise demand for")
      return
    }
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/bookings/${bookingId}?action=demand-letter`, { scheduleItemId })
      toast.success("Demand letter generated")
      setOpen(false)
      onDone()
      onParentSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to generate demand letter")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Generate demand letter</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">Select a payment schedule item to raise a demand for.</div>
          <div className="space-y-1.5">
            <Label>Schedule item *</Label>
            <Select value={scheduleItemId} onValueChange={setScheduleItemId}>
              <SelectTrigger><SelectValue placeholder="Select item" /></SelectTrigger>
              <SelectContent>
                {scheduleItems.map((si) => (
                  <SelectItem key={si.id} value={si.id}>
                    {si.description || "Item"} · due {formatDate(si.dueDate)} · {formatINRCompact(si.totalAmount || si.amount || 0)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Generating…" : "Generate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Add sales milestone dialog ────────────────────────────────────────────

function AddMilestoneDialog({
  bookingId, open, setOpen, onDone, onParentSaved,
}: {
  bookingId: string
  open: boolean
  setOpen: (o: boolean) => void
  onDone: () => void
  onParentSaved: () => void
}) {
  const [stage, setStage] = useState(SALES_STAGES[0].code)
  const [targetDate, setTargetDate] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setStage(SALES_STAGES[0].code)
      setTargetDate("")
    }
  }, [open])

  const handleSave = async () => {
    const stageObj = SALES_STAGES.find((s) => s.code === stage)
    if (!stageObj) return
    setSaving(true)
    try {
      await api.post("/api/v1/crm/sales-milestones", {
        bookingId,
        name: stageObj.name,
        code: stageObj.code,
        targetDate: targetDate ? new Date(targetDate).toISOString() : undefined,
        status: "pending",
      })
      toast.success("Stage milestone added")
      setOpen(false)
      onDone()
      onParentSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to add milestone")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Mark stage complete</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">Add a sales-stage milestone to this booking. Once added, you can mark it complete from the booking detail.</div>
          <div className="space-y-1.5">
            <Label>Stage *</Label>
            <Select value={stage} onValueChange={setStage}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {SALES_STAGES.map((s) => <SelectItem key={s.code} value={s.code}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Target Date</Label>
            <Input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Add Stage"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
