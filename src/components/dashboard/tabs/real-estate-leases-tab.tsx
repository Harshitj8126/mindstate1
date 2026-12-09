"use client"

/**
 * Real Estate CRM — Leases sub-tab (#8 of 13).
 *
 * Lists leases (GET /api/v1/crm/leases). Lease Detail dialog fetches
 * /api/v1/crm/leases/[id] (which returns the lease + its rentSchedules) and
 * renders the rent schedule with status badges + per-row "Mark Paid" button
 * calling POST /api/v1/crm/leases/[id]/rent-schedule/[itemId]/mark-paid.
 *
 * Also supports creating a new lease (POST /api/v1/crm/leases).
 */

import { useEffect, useState } from "react"
import {
  Home, RefreshCw, Plus, Phone, IndianRupee, Calendar, CheckCircle2, KeyRound,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger, DialogDescription } from "@/components/ui/dialog"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import {
  formatINR, formatINRCompact, formatDate, LoadingBlock, EmptyState,
  StatusBadge, SectionCard, KV,
  LEASE_STATUS_COLORS, RENT_STATUS_COLORS,
} from "./real-estate-shared"

interface Lease {
  id: string
  tenantName: string
  tenantPhone: string
  landlordName: string
  landlordPhone: string
  startDate: string
  endDate: string
  monthlyRent: number
  securityDeposit: number
  rentEscalation?: number
  brokerageAmount?: number
  status: string
  createdAt: string
  _count?: { rentSchedules: number }
}

interface LeaseDetail extends Lease {
  rentSchedules: any[]
}

export function RealEstateLeasesTab() {
  const [leases, setLeases] = useState<Lease[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ leases: Lease[]; count: number }>("/api/v1/crm/leases")
      setLeases(res.leases || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load leases")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div className="text-sm text-muted-foreground">
          {leases.length} lease{leases.length !== 1 ? "s" : ""}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
          <LeaseCreateDialog onSaved={load} open={createOpen} setOpen={setCreateOpen} trigger={
            <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm">
              <Plus className="w-4 h-4 mr-1.5" />Add Lease
            </Button>
          } />
        </div>
      </div>

      {loading ? (
        <LoadingBlock rows={4} />
      ) : leases.length === 0 ? (
        <EmptyState icon={Home} title="No leases yet" desc="Track rental agreements, rent schedules, deposits, and tenant/landlord contact details." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Tenant</TableHead>
              <TableHead>Landlord</TableHead>
              <TableHead>Period</TableHead>
              <TableHead className="text-right">Monthly Rent</TableHead>
              <TableHead className="text-right">Deposit</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Schedules</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {leases.map((l) => (
              <TableRow key={l.id} className="cursor-pointer hover:bg-secondary/30" onClick={() => setSelectedId(l.id)}>
                <TableCell>
                  <div className="font-medium text-sm">{l.tenantName}</div>
                  <div className="text-xs text-muted-foreground">{l.tenantPhone}</div>
                </TableCell>
                <TableCell>
                  <div className="text-sm">{l.landlordName}</div>
                  <div className="text-xs text-muted-foreground">{l.landlordPhone}</div>
                </TableCell>
                <TableCell className="text-xs">
                  {formatDate(l.startDate)} → {formatDate(l.endDate)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs">{formatINRCompact(l.monthlyRent)}</TableCell>
                <TableCell className="text-right font-mono text-xs">{formatINRCompact(l.securityDeposit)}</TableCell>
                <TableCell><StatusBadge status={l.status} colorMap={LEASE_STATUS_COLORS} /></TableCell>
                <TableCell className="text-right text-xs">{l._count?.rentSchedules ?? 0}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <LeaseDetailDialog
        leaseId={selectedId}
        onClose={() => setSelectedId(null)}
        onSaved={load}
      />
    </div>
  )
}

// ─── Lease create dialog ────────────────────────────────────────────────────

function LeaseCreateDialog({
  onSaved, trigger, open, setOpen,
}: {
  onSaved: () => void
  trigger: React.ReactNode
  open: boolean
  setOpen: (o: boolean) => void
}) {
  const [form, setForm] = useState({
    tenantName: "", tenantPhone: "",
    landlordName: "", landlordPhone: "",
    startDate: "", endDate: "",
    monthlyRent: 0, securityDeposit: 0,
    rentEscalation: 0, brokerageAmount: 0,
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.tenantName || !form.tenantPhone || !form.landlordName || !form.landlordPhone || !form.startDate || !form.endDate || !form.monthlyRent) {
      toast.error("Tenant + landlord info, dates, and monthly rent are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/leases", {
        ...form,
        monthlyRent: Number(form.monthlyRent),
        securityDeposit: Number(form.securityDeposit) || 0,
        rentEscalation: Number(form.rentEscalation) || undefined,
        brokerageAmount: Number(form.brokerageAmount) || undefined,
      })
      toast.success("Lease created")
      setOpen(false)
      setForm({ tenantName: "", tenantPhone: "", landlordName: "", landlordPhone: "", startDate: "", endDate: "", monthlyRent: 0, securityDeposit: 0, rentEscalation: 0, brokerageAmount: 0 })
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to create lease")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add lease</DialogTitle>
          <DialogDescription>Tenant + landlord info, lease period, monthly rent, deposit, brokerage.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Tenant Name *</Label>
            <Input value={form.tenantName} onChange={(e) => setForm({ ...form, tenantName: e.target.value })} placeholder="Anjali Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Tenant Phone *</Label>
            <Input value={form.tenantPhone} onChange={(e) => setForm({ ...form, tenantPhone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Landlord Name *</Label>
            <Input value={form.landlordName} onChange={(e) => setForm({ ...form, landlordName: e.target.value })} placeholder="Sun Properties" />
          </div>
          <div className="space-y-1.5">
            <Label>Landlord Phone *</Label>
            <Input value={form.landlordPhone} onChange={(e) => setForm({ ...form, landlordPhone: e.target.value })} placeholder="+91 9123456780" />
          </div>
          <div className="space-y-1.5">
            <Label>Start Date *</Label>
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>End Date *</Label>
            <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>Monthly Rent (₹) *</Label>
            <Input type="number" value={form.monthlyRent} onChange={(e) => setForm({ ...form, monthlyRent: parseFloat(e.target.value) || 0 })} placeholder="25000" />
          </div>
          <div className="space-y-1.5">
            <Label>Security Deposit (₹)</Label>
            <Input type="number" value={form.securityDeposit} onChange={(e) => setForm({ ...form, securityDeposit: parseFloat(e.target.value) || 0 })} placeholder="50000" />
          </div>
          <div className="space-y-1.5">
            <Label>Annual Rent Escalation (%)</Label>
            <Input type="number" value={form.rentEscalation} onChange={(e) => setForm({ ...form, rentEscalation: parseFloat(e.target.value) || 0 })} placeholder="5" />
          </div>
          <div className="space-y-1.5">
            <Label>Brokerage Amount (₹)</Label>
            <Input type="number" value={form.brokerageAmount} onChange={(e) => setForm({ ...form, brokerageAmount: parseFloat(e.target.value) || 0 })} placeholder="12500" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Create Lease"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Lease detail dialog ────────────────────────────────────────────────────

function LeaseDetailDialog({
  leaseId, onClose, onSaved,
}: {
  leaseId: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const [lease, setLease] = useState<LeaseDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [payingIds, setPayingIds] = useState<Set<string>>(new Set())

  const load = async () => {
    if (!leaseId) return
    setLoading(true)
    try {
      const res = await api.get<{ lease: LeaseDetail }>(`/api/v1/crm/leases/${leaseId}`)
      setLease(res.lease)
    } catch (err: any) {
      toast.error(err.message || "Failed to load lease")
      onClose()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!leaseId) {
      setLease(null)
      return
    }
    load()
  }, [leaseId])

  const markPaid = async (itemId: string) => {
    if (!leaseId) return
    setPayingIds(new Set(payingIds).add(itemId))
    try {
      await api.post(`/api/v1/crm/leases/${leaseId}/rent-schedule/${itemId}/mark-paid`, {})
      toast.success("Marked paid")
      load(); onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to mark paid")
    } finally {
      const next = new Set(payingIds)
      next.delete(itemId)
      setPayingIds(next)
    }
  }

  if (!leaseId) return null

  const schedule = lease?.rentSchedules || []
  const totalRent = schedule.reduce((s, r) => s + (r.amount || 0), 0)
  const totalPaid = schedule.filter((r) => r.status === "paid").reduce((s, r) => s + (r.amount || 0), 0)
  const totalPending = totalRent - totalPaid

  return (
    <Dialog open={!!leaseId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="w-5 h-5" />
            {loading ? "Loading…" : lease ? `Lease — ${lease.tenantName} ↔ ${lease.landlordName}` : "Lease"}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <LoadingBlock rows={3} />
        ) : lease ? (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <Card>
                <CardContent className="p-4 space-y-1">
                  <div className="text-xs text-muted-foreground mb-1">Tenant</div>
                  <KV label="Name" value={lease.tenantName} />
                  <KV label="Phone" value={lease.tenantPhone} />
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4 space-y-1">
                  <div className="text-xs text-muted-foreground mb-1">Landlord</div>
                  <KV label="Name" value={lease.landlordName} />
                  <KV label="Phone" value={lease.landlordPhone} />
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardContent className="p-4 grid sm:grid-cols-3 gap-x-6 gap-y-1">
                <KV label="Period" value={`${formatDate(lease.startDate)} → ${formatDate(lease.endDate)}`} />
                <KV label="Monthly Rent" value={formatINR(lease.monthlyRent)} />
                <KV label="Security Deposit" value={formatINR(lease.securityDeposit)} />
                <KV label="Rent Escalation" value={lease.rentEscalation ? `${lease.rentEscalation}%/yr` : "—"} />
                <KV label="Brokerage" value={lease.brokerageAmount ? formatINR(lease.brokerageAmount) : "—"} />
                <KV label="Status" value={<StatusBadge status={lease.status} colorMap={LEASE_STATUS_COLORS} />} />
              </CardContent>
            </Card>

            <SectionCard title="Rent schedule" icon={Calendar}>
              <div className="grid grid-cols-3 gap-3 mb-3">
                <div className="text-xs text-muted-foreground">Total: <span className="font-medium text-foreground">{formatINRCompact(totalRent)}</span></div>
                <div className="text-xs text-muted-foreground">Paid: <span className="font-medium text-brand">{formatINRCompact(totalPaid)}</span></div>
                <div className="text-xs text-muted-foreground">Pending: <span className="font-medium text-amber-700">{formatINRCompact(totalPending)}</span></div>
              </div>
              {schedule.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Year</TableHead>
                      <TableHead>Month</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Due Date</TableHead>
                      <TableHead>Paid Date</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {schedule.map((r: any) => (
                      <TableRow key={r.id}>
                        <TableCell className="text-xs">{r.year}</TableCell>
                        <TableCell className="text-xs">{r.month}</TableCell>
                        <TableCell className="text-right text-xs font-mono">{formatINRCompact(r.amount)}</TableCell>
                        <TableCell className="text-xs">{formatDate(r.dueDate)}</TableCell>
                        <TableCell className="text-xs">{r.paidDate ? formatDate(r.paidDate) : "—"}</TableCell>
                        <TableCell><StatusBadge status={r.status} colorMap={RENT_STATUS_COLORS} /></TableCell>
                        <TableCell>
                          {r.status !== "paid" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={payingIds.has(r.id)}
                              onClick={() => markPaid(r.id)}
                            >
                              {payingIds.has(r.id) ? "Marking…" : "Mark Paid"}
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState icon={Calendar} title="No rent schedule" desc="Rent schedule rows are auto-created when the lease is established." />
              )}
            </SectionCard>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
