"use client"

import { useEffect, useState, useCallback } from "react"
import { Loader2, RotateCcw, Plus, Shield, Check, Star } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { toast } from "sonner"

type Policy = {
  id: string
  tenantId: string
  name: string
  archetype: string
  returnWindowDays: number
  restockingFeePct: number
  refundMethod: string
  isReturnable: boolean
  replacementOnly: boolean
  description: string | null
  isActive: boolean
  isDefault: boolean
  createdAt: string
}

const ARCHETYPES = [
  { value: "no_refund", label: "No Refund" },
  { value: "replacement_only", label: "Replacement Only" },
  { value: "return_full", label: "Full Return" },
  { value: "return_partial", label: "Partial Return" },
  { value: "store_credit", label: "Store Credit" },
  { value: "non_refundable_service", label: "Non-refundable Service" },
]

export default function AdminRefundPoliciesPage() {
  const [policies, setPolicies] = useState<Policy[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<Policy | null>(null)
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/v1/admin/refund-policies?limit=200", {
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      setPolicies(data.policies || [])
    } catch {
      toast.error("Failed to load refund policies")
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => { load() }, [load])

  const handleSetDefault = async (id: string) => {
    const res = await fetch(`/api/v1/admin/refund-policies/${id}/set-default`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) { toast.success("Default policy set"); load() }
    else toast.error("Failed to set default")
  }

  if (loading) return <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin" /></div>

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2"><RotateCcw className="w-6 h-6" /> Refund Policies</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage refund policies across all tenants. {policies.length} policies.</p>
        </div>
        <Button onClick={() => setShowCreate(true)}><Plus className="w-4 h-4 mr-2" /> Create Policy</Button>
      </div>

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">All Policies</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[600px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left p-3 font-medium">Name</th>
                  <th className="text-left p-3 font-medium">Archetype</th>
                  <th className="text-left p-3 font-medium">Window</th>
                  <th className="text-left p-3 font-medium">Restocking</th>
                  <th className="text-left p-3 font-medium">Method</th>
                  <th className="text-left p-3 font-medium">Returnable</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-center p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {policies.map((p) => (
                  <tr key={p.id} className="border-b hover:bg-muted/30">
                    <td className="p-3 font-medium">
                      {p.name}
                      {p.isDefault && <Badge className="ml-2 text-[10px]"><Star className="w-3 h-3 mr-1" />Default</Badge>}
                    </td>
                    <td className="p-3"><Badge variant="outline" className="text-xs">{p.archetype.replace(/_/g, " ")}</Badge></td>
                    <td className="p-3">{p.returnWindowDays}d</td>
                    <td className="p-3">{p.restockingFeePct}%</td>
                    <td className="p-3">{p.refundMethod}</td>
                    <td className="p-3">{p.isReturnable ? "✓" : "✗"}</td>
                    <td className="p-3"><Badge variant={p.isActive ? "default" : "secondary"}>{p.isActive ? "Active" : "Inactive"}</Badge></td>
                    <td className="p-3">
                      <div className="flex gap-1 justify-center">
                        {!p.isDefault && p.isActive && (
                          <Button size="sm" variant="outline" onClick={() => handleSetDefault(p.id)}>Set Default</Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>Edit</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {(showCreate || editing) && (
        <PolicyDialog
          policy={editing}
          token={token!}
          onClose={() => { setShowCreate(false); setEditing(null) }}
          onSaved={() => { setShowCreate(false); setEditing(null); load() }}
        />
      )}
    </div>
  )
}

function PolicyDialog({ policy, token, onClose, onSaved }: {
  policy: Policy | null
  token: string
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(policy?.name || "")
  const [archetype, setArchetype] = useState(policy?.archetype || "return_full")
  const [returnWindowDays, setReturnWindowDays] = useState(policy?.returnWindowDays ?? 7)
  const [restockingFeePct, setRestockingFeePct] = useState(policy?.restockingFeePct ?? 0)
  const [refundMethod, setRefundMethod] = useState(policy?.refundMethod || "source")
  const [description, setDescription] = useState(policy?.description || "")
  // tenantId is required when creating (policy === null). For edits the
  // tenantId is fixed on the existing row and we don't send it in the PATCH
  // body — the server uses the existing row's tenantId.
  const [tenantId, setTenantId] = useState(policy?.tenantId || "")
  const [saving, setSaving] = useState(false)

  const save = async () => {
    setSaving(true)
    try {
      // In create mode we MUST pass tenantId (the admin is creating a policy
      // for a specific tenant — there's no "global" policy table). The previous
      // bug was `tenantId: policy?.tenantId` in the create branch which is
      // always undefined (policy is null in create mode) — the API then
      // rejected the request with "tenantId required".
      if (!policy && !tenantId.trim()) {
        toast.error("Tenant ID is required to create a policy")
        return
      }
      const body = { name, archetype, returnWindowDays, restockingFeePct, refundMethod, description }
      const url = policy
        ? `/api/v1/admin/refund-policies/${policy.id}`
        : "/api/v1/admin/refund-policies"
      const method = policy ? "PATCH" : "POST"
      const fullBody = policy ? body : { ...body, tenantId }
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(fullBody),
      })
      if (!res.ok) { const d = await res.json(); toast.error(d.error || "Failed to save"); return }
      toast.success("Policy saved")
      onSaved()
    } catch { toast.error("Failed to save") }
    finally { setSaving(false) }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{policy ? "Edit Policy" : "Create Policy"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          {!policy && (
            <div>
              <Label>Tenant ID</Label>
              <Input value={tenantId} onChange={(e) => setTenantId(e.target.value)} placeholder="Tenant ID (e.g. cuid)" />
              <p className="text-xs text-muted-foreground mt-1">The tenant this policy will belong to.</p>
            </div>
          )}
          <div>
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="7-day return" />
          </div>
          <div>
            <Label>Archetype</Label>
            <Select value={archetype} onValueChange={setArchetype}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ARCHETYPES.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Return Window (days)</Label>
              <Input type="number" value={returnWindowDays} onChange={(e) => setReturnWindowDays(Number(e.target.value))} />
            </div>
            <div>
              <Label>Restocking Fee (%)</Label>
              <Input type="number" value={restockingFeePct} onChange={(e) => setRestockingFeePct(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <Label>Refund Method</Label>
            <Select value={refundMethod} onValueChange={setRefundMethod}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="source">Source (original payment)</SelectItem>
                <SelectItem value="store_credit">Store Credit</SelectItem>
                <SelectItem value="wallet">Wallet</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Description</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="7-day return, full refund, no restocking fee" rows={2} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
