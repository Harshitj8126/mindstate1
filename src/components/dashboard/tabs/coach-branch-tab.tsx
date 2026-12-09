"use client"

// src/components/dashboard/tabs/coach-branch-tab.tsx
//
// Phase 2 — Coaching ERP Operations Core
// Sub-tabs: Branches | P&L | Users | Royalties

import { useEffect, useState } from "react"
import {
  Building2, TrendingUp, Users as UsersIcon, IndianRupee, Plus, Pencil,
  Loader2, X, UserPlus, Wallet,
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
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

export function CoachBranchTab() {
  return (
    <Tabs defaultValue="branches" className="w-full">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="branches"><Building2 className="w-4 h-4 mr-2" /> Branches</TabsTrigger>
        <TabsTrigger value="pnl"><TrendingUp className="w-4 h-4 mr-2" /> P&L</TabsTrigger>
        <TabsTrigger value="users"><UsersIcon className="w-4 h-4 mr-2" /> Users</TabsTrigger>
        <TabsTrigger value="royalties"><IndianRupee className="w-4 h-4 mr-2" /> Royalties</TabsTrigger>
      </TabsList>
      <TabsContent value="branches" className="mt-4"><BranchesPanel /></TabsContent>
      <TabsContent value="pnl" className="mt-4"><PnlPanel /></TabsContent>
      <TabsContent value="users" className="mt-4"><UsersPanel /></TabsContent>
      <TabsContent value="royalties" className="mt-4"><RoyaltiesPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Branches panel ───────────────────────────────────────────────────────
function BranchesPanel() {
  const [branches, setBranches] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({
    name: "", address: "", city: "", state: "", phone: "", email: "",
    isFranchise: false, franchiseOwnerName: "", franchiseOwnerPhone: "",
    royaltyPercent: 15, gstNumber: "",
  })

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/branches?limit=100").then((r) => setBranches(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    try {
      await api.post("/api/v1/coaching/branches", {
        ...form,
        royaltyPercent: Number(form.royaltyPercent) || 15,
        isFranchise: !!form.isFranchise,
      })
      toast.success("Branch created")
      setCreateOpen(false)
      setForm({ name: "", address: "", city: "", state: "", phone: "", email: "", isFranchise: false, franchiseOwnerName: "", franchiseOwnerPhone: "", royaltyPercent: 15, gstNumber: "" })
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const handleSuspend = async (b: any) => {
    if (!confirm(`Suspend branch "${b.name}"?`)) return
    try { await api.delete(`/api/v1/coaching/branches/${b.id}`); toast.success("Branch suspended"); load() } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">Branches ({branches.length})</h3>
        <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" /> Add Branch</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : branches.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No branches yet.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {branches.map((b) => (
            <Card key={b.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold">{b.name}</p>
                    <p className="text-xs text-muted-foreground">{b.city || "—"}, {b.state || "—"}</p>
                  </div>
                  <div className="flex flex-col gap-1">
                    {b.isFranchise && <Badge className="bg-purple-100 text-purple-700">Franchise</Badge>}
                    <Badge className={b.status === "active" ? "bg-green-100 text-green-700" : b.status === "suspended" ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-700"}>{b.status}</Badge>
                  </div>
                </div>
                {b.isFranchise && (
                  <div className="text-sm">
                    <p>Owner: {b.franchiseOwnerName || "—"}</p>
                    <p>Royalty: {b.royaltyPercent}%</p>
                  </div>
                )}
                {b.gstNumber && <p className="text-xs text-muted-foreground">GST: {b.gstNumber}</p>}
                {b.status === "active" && (
                  <Button size="sm" variant="outline" onClick={() => handleSuspend(b)}><X className="w-4 h-4 mr-1" /> Suspend</Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add Branch</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><Label>Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="col-span-2"><Label>Address</Label><Textarea value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
            <div><Label>City</Label><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
            <div><Label>State</Label><Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} /></div>
            <div><Label>Phone</Label><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div><Label>Email</Label><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="col-span-2 flex items-center gap-2">
              <input type="checkbox" id="isFranchise" checked={form.isFranchise} onChange={(e) => setForm({ ...form, isFranchise: e.target.checked })} />
              <Label htmlFor="isFranchise">Is Franchise</Label>
            </div>
            {form.isFranchise && (
              <>
                <div><Label>Franchise Owner Name</Label><Input value={form.franchiseOwnerName} onChange={(e) => setForm({ ...form, franchiseOwnerName: e.target.value })} /></div>
                <div><Label>Franchise Owner Phone</Label><Input value={form.franchiseOwnerPhone} onChange={(e) => setForm({ ...form, franchiseOwnerPhone: e.target.value })} /></div>
                <div><Label>Royalty %</Label><Input type="number" value={form.royaltyPercent} onChange={(e) => setForm({ ...form, royaltyPercent: e.target.value })} /></div>
              </>
            )}
            <div><Label>GST Number</Label><Input value={form.gstNumber} onChange={(e) => setForm({ ...form, gstNumber: e.target.value })} /></div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Create</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── P&L panel ──────────────────────────────────────────────────────────────
function PnlPanel() {
  const [branches, setBranches] = useState<any[]>([])
  const [branchId, setBranchId] = useState<string>("")
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7))
  const [pnl, setPnl] = useState<any>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.get<{ rows: any[] }>("/api/v1/coaching/branches?limit=100").then((r) => setBranches(r.rows || [])).catch(() => {})
  }, [])

  useEffect(() => {
    if (!branchId) return
    setLoading(true)
    api.get<{ pnl: any }>(`/api/v1/coaching/branches/${branchId}/pnl?period=${period}`).then((r) => setPnl(r.pnl)).catch(() => {}).finally(() => setLoading(false))
  }, [branchId, period])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <Select value={branchId || "none"} onValueChange={(v) => setBranchId(v === "none" ? "" : v)}>
          <SelectTrigger className="w-56"><SelectValue placeholder="Select branch" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No branch</SelectItem>
            {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-40" />
      </div>

      {!branchId ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">Select a branch + period.</CardContent></Card>
      ) : loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : pnl ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <StatCard label="Revenue" value={`₹${pnl.revenue || 0}`} color="bg-emerald-100 text-emerald-700" />
          <StatCard label="Expenses" value={`₹${pnl.expenses || 0}`} color="bg-red-100 text-red-700" />
          <StatCard label="Faculty Payout" value={`₹${pnl.facultyPayout || 0}`} color="bg-orange-100 text-orange-700" />
          <StatCard label="Royalty" value={`₹${pnl.royalty || 0}`} color="bg-purple-100 text-purple-700" />
          <StatCard label="Net Profit" value={`₹${pnl.netProfit || 0}`} color="bg-blue-100 text-blue-700" />
        </div>
      ) : null}
    </div>
  )
}

function StatCard({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <Card>
      <CardContent className="p-4 text-center">
        <Badge className={color}>{label}</Badge>
        <p className="text-2xl font-bold mt-2">{value}</p>
      </CardContent>
    </Card>
  )
}

// ─── Users panel ──────────────────────────────────────────────────────────
function UsersPanel() {
  const [branches, setBranches] = useState<any[]>([])
  const [branchId, setBranchId] = useState<string>("")
  const [users, setUsers] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<any>({ userId: "", role: "staff", canViewPnL: false, canEditFees: false, canEditAttendance: false })

  useEffect(() => {
    api.get<{ rows: any[] }>("/api/v1/coaching/branches?limit=100").then((r) => setBranches(r.rows || [])).catch(() => {})
  }, [])

  const load = () => {
    if (!branchId) return
    setLoading(true)
    api.get<{ users: any[] }>(`/api/v1/coaching/branches/${branchId}/users`).then((r) => setUsers(r.users || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [branchId])

  const handleCreate = async () => {
    try {
      await api.post(`/api/v1/coaching/branches/${branchId}/users`, form)
      toast.success("User added")
      setCreateOpen(false)
      setForm({ userId: "", role: "staff", canViewPnL: false, canEditFees: false, canEditAttendance: false })
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const handleRemove = async (u: any) => {
    if (!confirm(`Remove "${u.user?.name || u.userId}" from this branch?`)) return
    try { await api.delete(`/api/v1/coaching/branches/${branchId}/users/${u.userId}`); toast.success("Removed"); load() } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Select value={branchId || "none"} onValueChange={(v) => setBranchId(v === "none" ? "" : v)}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Select branch" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No branch</SelectItem>
              {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
          {branchId && <Button onClick={() => setCreateOpen(true)}><UserPlus className="w-4 h-4 mr-2" /> Add User</Button>}
        </div>
      </div>

      {!branchId ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">Select a branch.</CardContent></Card>
      ) : loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : users.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No users in this branch.</CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50"><tr>
                  <th className="text-left p-3">User</th><th className="text-left p-3">Role</th>
                  <th className="text-center p-3">P&L</th><th className="text-center p-3">Fees</th>
                  <th className="text-center p-3">Attendance</th><th className="text-right p-3">Actions</th>
                </tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-t">
                      <td className="p-3">{u.user?.name || u.userId}<br /><span className="text-xs text-muted-foreground">{u.user?.email}</span></td>
                      <td className="p-3"><Badge>{u.role}</Badge></td>
                      <td className="text-center p-3">{u.canViewPnL ? "✓" : "—"}</td>
                      <td className="text-center p-3">{u.canEditFees ? "✓" : "—"}</td>
                      <td className="text-center p-3">{u.canEditAttendance ? "✓" : "—"}</td>
                      <td className="text-right p-3"><Button size="sm" variant="outline" onClick={() => handleRemove(u)}>Remove</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Add Branch User</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div><Label>User ID</Label><Input value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })} placeholder="cuid" /></div>
            <div><Label>Role</Label>
              <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="branch_admin">branch_admin</SelectItem>
                  <SelectItem value="faculty">faculty</SelectItem>
                  <SelectItem value="staff">staff</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.canViewPnL} onChange={(e) => setForm({ ...form, canViewPnL: e.target.checked })} /> Can View P&L</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.canEditFees} onChange={(e) => setForm({ ...form, canEditFees: e.target.checked })} /> Can Edit Fees</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.canEditAttendance} onChange={(e) => setForm({ ...form, canEditAttendance: e.target.checked })} /> Can Edit Attendance</label>
            </div>
          </div>
          <DialogFooter><Button onClick={handleCreate}>Add</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ─── Royalties panel ────────────────────────────────────────────────────────
function RoyaltiesPanel() {
  const [royalties, setRoyalties] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [payPeriod, setPayPeriod] = useState(new Date().toISOString().slice(0, 7))

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>(`/api/v1/coaching/royalties?payPeriod=${payPeriod}&limit=100`).then((r) => setRoyalties(r.rows || [])).catch(() => {}).finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [payPeriod])

  const handleGenerate = async () => {
    try {
      const r = await api.post<{ generated: number }>("/api/v1/coaching/royalties/generate", { payPeriod })
      toast.success(`Generated ${r.generated} royalties for ${payPeriod}`)
      load()
    } catch (e: any) { toast.error(e.message) }
  }
  const handlePay = async (r: any) => {
    try {
      await api.post(`/api/v1/coaching/royalties/${r.id}/pay`, {})
      toast.success("Royalty paid")
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Label>Period:</Label>
          <Input type="month" value={payPeriod} onChange={(e) => setPayPeriod(e.target.value)} className="w-40" />
          <Button onClick={handleGenerate}><Wallet className="w-4 h-4 mr-2" /> Generate</Button>
        </div>
        <h3 className="text-lg font-semibold">{royalties.length} royalties</h3>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : royalties.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No royalties for {payPeriod}. Click "Generate" to create (only franchise branches get royalty invoices).</CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 sticky top-0"><tr>
                  <th className="text-left p-3">Branch</th><th className="text-left p-3">Period</th>
                  <th className="text-right p-3">Gross</th><th className="text-right p-3">%</th>
                  <th className="text-right p-3">Royalty</th><th className="text-center p-3">Status</th>
                  <th className="text-right p-3">Action</th>
                </tr></thead>
                <tbody>
                  {royalties.map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="p-3">{r.branch?.name || "—"}</td>
                      <td className="p-3">{r.payPeriod}</td>
                      <td className="text-right p-3">₹{r.grossFeeCollection}</td>
                      <td className="text-right p-3">{r.royaltyPercent}%</td>
                      <td className="text-right p-3 font-semibold">₹{r.royaltyAmount}</td>
                      <td className="text-center p-3"><Badge className={r.status === "paid" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}>{r.status}</Badge></td>
                      <td className="text-right p-3">
                        {r.status !== "paid" && <Button size="sm" variant="outline" onClick={() => handlePay(r)}><Wallet className="w-4 h-4 mr-1" /> Pay</Button>}
                      </td>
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
