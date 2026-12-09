"use client"

/**
 * Real Estate CRM — Brokers sub-tab (#7 of 13).
 *
 * Lists brokers (GET /api/v1/crm/brokers). Broker Detail dialog shows the
 * commission summary (totalAccrued / totalPaid / totalPending) + a ledger
 * of CrmCommissionAccrual rows with status badges. Each ledger row exposes
 * Approve / Pay action buttons which POST to:
 *   /api/v1/crm/brokers/[id]?action=approve   { accrualId }
 *   /api/v1/crm/brokers/[id]?action=pay       { accrualId, payoutReference }
 *
 * Also supports onboarding a new broker (POST /api/v1/crm/brokers).
 */

import { useEffect, useState } from "react"
import {
  Users, RefreshCw, Plus, Phone, Mail, ShieldCheck, IndianRupee, TrendingUp, Wallet,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger, DialogDescription } from "@/components/ui/dialog"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import {
  formatINR, formatINRCompact, formatDate, LoadingBlock, EmptyState,
  StatusBadge, SectionCard, KV,
  COMMISSION_STATUS_COLORS, COMMISSION_STATUS_LABELS,
} from "./real-estate-shared"

interface Broker {
  id: string
  name: string
  firmName?: string
  phone: string
  email?: string
  reraNumber?: string
  pan?: string
  gstin?: string
  tier?: string
  status: string
  createdAt: string
  _count?: { commissionAccruals: number }
}

interface BrokerDetail extends Broker {
  commissionAccruals: any[]
}

interface BrokerSummary {
  totalAccrued: number
  totalPaid: number
  totalPending: number
  totalDeals: number
}

export function RealEstateBrokersTab() {
  const [brokers, setBrokers] = useState<Broker[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ brokers: Broker[]; count: number }>("/api/v1/crm/brokers")
      setBrokers(res.brokers || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load brokers")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center flex-wrap gap-3">
        <div className="text-sm text-muted-foreground">
          {brokers.length} broker{brokers.length !== 1 ? "s" : ""} / channel partner{brokers.length !== 1 ? "s" : ""}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
          <BrokerCreateDialog onSaved={load} open={createOpen} setOpen={setCreateOpen} trigger={
            <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm">
              <Plus className="w-4 h-4 mr-1.5" />Onboard Broker
            </Button>
          } />
        </div>
      </div>

      {loading ? (
        <LoadingBlock rows={4} />
      ) : brokers.length === 0 ? (
        <EmptyState icon={Users} title="No brokers onboarded" desc="Onboard channel partners to track commissions, TDS, and payouts. RERA registration recommended." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Broker / Firm</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>RERA</TableHead>
              <TableHead>Tier</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Deals</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {brokers.map((b) => (
              <TableRow key={b.id} className="cursor-pointer hover:bg-secondary/30" onClick={() => setSelectedId(b.id)}>
                <TableCell>
                  <div className="font-medium text-sm">{b.firmName ? `${b.firmName} — ${b.name}` : b.name}</div>
                </TableCell>
                <TableCell>
                  <div className="text-xs">{b.phone}</div>
                  <div className="text-[11px] text-muted-foreground">{b.email || "—"}</div>
                </TableCell>
                <TableCell>
                  {b.reraNumber ? (
                    <Badge variant="outline" className="text-[10px]"><ShieldCheck className="w-3 h-3 mr-1 text-brand" />{b.reraNumber}</Badge>
                  ) : <span className="text-xs text-muted-foreground">—</span>}
                </TableCell>
                <TableCell><span className="text-xs capitalize">{b.tier || "—"}</span></TableCell>
                <TableCell>
                  <Badge className={b.status === "active" ? "bg-brand/15 text-brand text-[10px]" : "bg-slate-100 text-slate-700 text-[10px]"}>
                    {b.status}
                  </Badge>
                </TableCell>
                <TableCell className="text-right text-xs">{b._count?.commissionAccruals ?? 0}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <BrokerDetailDialog
        brokerId={selectedId}
        onClose={() => setSelectedId(null)}
        onSaved={load}
      />
    </div>
  )
}

// ─── Broker create dialog ───────────────────────────────────────────────────

function BrokerCreateDialog({
  onSaved, trigger, open, setOpen,
}: {
  onSaved: () => void
  trigger: React.ReactNode
  open: boolean
  setOpen: (o: boolean) => void
}) {
  const [form, setForm] = useState({
    name: "", firmName: "", phone: "", email: "",
    reraNumber: "", pan: "", gstin: "", tier: "tier1",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.name || !form.phone) {
      toast.error("Name and phone are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/brokers", form)
      toast.success("Broker onboarded")
      setOpen(false)
      setForm({ name: "", firmName: "", phone: "", email: "", reraNumber: "", pan: "", gstin: "", tier: "tier1" })
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to onboard broker")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Onboard broker</DialogTitle>
          <DialogDescription>Channel partners earn commission on bookings they refer. RERA registration recommended for compliance.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Contact Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Rajesh Kumar" />
          </div>
          <div className="space-y-1.5">
            <Label>Firm Name</Label>
            <Input value={form.firmName} onChange={(e) => setForm({ ...form, firmName: e.target.value })} placeholder="Kumar Realtors LLP" />
          </div>
          <div className="space-y-1.5">
            <Label>Phone *</Label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Email</Label>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="rajesh@kumarrealtors.in" />
          </div>
          <div className="space-y-1.5">
            <Label>RERA Number</Label>
            <Input value={form.reraNumber} onChange={(e) => setForm({ ...form, reraNumber: e.target.value })} placeholder="A52100001234" />
          </div>
          <div className="space-y-1.5">
            <Label>PAN</Label>
            <Input value={form.pan} onChange={(e) => setForm({ ...form, pan: e.target.value })} placeholder="ABCDE1234F" />
          </div>
          <div className="space-y-1.5">
            <Label>GSTIN</Label>
            <Input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} placeholder="27ABCDE1234F1Z5" />
          </div>
          <div className="space-y-1.5">
            <Label>Tier</Label>
            <Select value={form.tier} onValueChange={(v) => setForm({ ...form, tier: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="tier1">Tier 1 (Premier)</SelectItem>
                <SelectItem value="tier2">Tier 2 (Standard)</SelectItem>
                <SelectItem value="tier3">Tier 3 (Occasional)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Onboard"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Broker detail dialog ───────────────────────────────────────────────────

function BrokerDetailDialog({
  brokerId, onClose, onSaved,
}: {
  brokerId: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const [broker, setBroker] = useState<BrokerDetail | null>(null)
  const [summary, setSummary] = useState<BrokerSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [payoutRef, setPayoutRef] = useState<Record<string, string>>({})

  const load = async () => {
    if (!brokerId) return
    setLoading(true)
    try {
      const res = await api.get<{ broker: BrokerDetail; summary: BrokerSummary }>(`/api/v1/crm/brokers/${brokerId}`)
      setBroker(res.broker)
      setSummary(res.summary)
    } catch (err: any) {
      toast.error(err.message || "Failed to load broker")
      onClose()
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!brokerId) {
      setBroker(null)
      setSummary(null)
      return
    }
    load()
  }, [brokerId])

  const approve = async (accrualId: string) => {
    try {
      await api.post(`/api/v1/crm/brokers/${brokerId}?action=approve`, { accrualId })
      toast.success("Commission approved")
      load(); onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to approve")
    }
  }

  const pay = async (accrualId: string) => {
    const ref = payoutRef[accrualId] || "bank-transfer"
    try {
      await api.post(`/api/v1/crm/brokers/${brokerId}?action=pay`, { accrualId, payoutReference: ref })
      toast.success("Commission payout recorded")
      load(); onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to record payout")
    }
  }

  if (!brokerId) return null

  return (
    <Dialog open={!!brokerId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="w-5 h-5" />
            {loading ? "Loading…" : broker ? `${broker.firmName ? broker.firmName + " — " + broker.name : broker.name}` : "Broker"}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <LoadingBlock rows={3} />
        ) : broker ? (
          <div className="space-y-4">
            {/* Broker info */}
            <Card>
              <CardContent className="p-4 grid sm:grid-cols-2 gap-x-6 gap-y-1">
                <KV label="Phone" value={broker.phone} />
                <KV label="Email" value={broker.email || "—"} />
                <KV label="RERA Number" value={broker.reraNumber || "Not registered"} />
                <KV label="PAN" value={broker.pan || "—"} />
                <KV label="GSTIN" value={broker.gstin || "—"} />
                <KV label="Tier" value={<span className="capitalize">{broker.tier || "—"}</span>} />
                <KV label="Status" value={<Badge className={broker.status === "active" ? "bg-brand/15 text-brand text-[10px]" : "bg-slate-100 text-slate-700 text-[10px]"}>{broker.status}</Badge>} />
                <KV label="Onboarded" value={formatDate(broker.createdAt)} />
              </CardContent>
            </Card>

            {/* Commission summary */}
            <div className="grid grid-cols-3 gap-3">
              <Card className="border-amber-200">
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground flex items-center gap-1"><IndianRupee className="w-3 h-3" />Total Accrued</div>
                  <div className="text-xl font-bold mt-1">{formatINRCompact(summary?.totalAccrued ?? 0)}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">{summary?.totalDeals ?? 0} deal{summary?.totalDeals === 1 ? "" : "s"}</div>
                </CardContent>
              </Card>
              <Card className="border-brand/30">
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground flex items-center gap-1"><TrendingUp className="w-3 h-3" />Total Paid</div>
                  <div className="text-xl font-bold mt-1 text-brand">{formatINRCompact(summary?.totalPaid ?? 0)}</div>
                </CardContent>
              </Card>
              <Card className="border-amber-200">
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground flex items-center gap-1"><Wallet className="w-3 h-3" />Pending Payout</div>
                  <div className="text-xl font-bold mt-1 text-amber-700">{formatINRCompact(summary?.totalPending ?? 0)}</div>
                </CardContent>
              </Card>
            </div>

            {/* Commission ledger */}
            <SectionCard title="Commission ledger" icon={IndianRupee}>
              {broker.commissionAccruals?.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Created</TableHead>
                      <TableHead>Deal Value</TableHead>
                      <TableHead className="text-right">Commission</TableHead>
                      <TableHead className="text-right">TDS</TableHead>
                      <TableHead className="text-right">Net Payable</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {broker.commissionAccruals.map((a: any) => (
                      <TableRow key={a.id}>
                        <TableCell className="text-xs">{formatDate(a.createdAt)}</TableCell>
                        <TableCell className="text-xs font-mono">{formatINRCompact(a.dealValue || 0)}</TableCell>
                        <TableCell className="text-right text-xs font-mono">{formatINRCompact(a.commissionAmount || 0)}</TableCell>
                        <TableCell className="text-right text-xs font-mono text-rose-600">-{formatINRCompact(a.tdsAmount || 0)}</TableCell>
                        <TableCell className="text-right text-xs font-mono font-medium">{formatINRCompact(a.netPayable || 0)}</TableCell>
                        <TableCell><StatusBadge status={a.status} colorMap={COMMISSION_STATUS_COLORS} labelMap={COMMISSION_STATUS_LABELS} /></TableCell>
                        <TableCell>
                          <div className="flex gap-1.5 items-center">
                            {a.status === "accrued" && (
                              <Button size="sm" variant="outline" onClick={() => approve(a.id)}>Approve</Button>
                            )}
                            {a.status === "approved" && (
                              <>
                                <Input
                                  className="w-24 h-7 text-xs"
                                  placeholder="UTR/ref"
                                  value={payoutRef[a.id] || ""}
                                  onChange={(e) => setPayoutRef({ ...payoutRef, [a.id]: e.target.value })}
                                />
                                <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => pay(a.id)}>Pay</Button>
                              </>
                            )}
                            {a.status === "paid" && (
                              <span className="text-[11px] text-muted-foreground">paid out</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState icon={IndianRupee} title="No commission accruals" desc="Commissions accrue automatically when a booking with this broker is created." />
              )}
            </SectionCard>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
