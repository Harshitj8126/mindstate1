"use client"
import { useEffect, useState } from "react"
import { Loader2, Plus, Building2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"

export default function AdminWhiteLabelPage() {
  const [resellers, setResellers] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState("")
  const [domain, setDomain] = useState("")
  const [revenueShare, setRevenueShare] = useState("15")
  const [creating, setCreating] = useState(false)

  const load = () => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/resellers?limit=50", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setResellers(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    if (!name.trim()) return
    setCreating(true)
    const token = localStorage.getItem("admin_token")
    try {
      const res = await fetch("/api/v1/admin/resellers", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name, customDomain: domain, revenueSharePercent: parseFloat(revenueShare) }),
      })
      if (res.ok) { toast.success("Reseller created"); setShowCreate(false); setName(""); setDomain(""); load() }
      else { const d = await res.json(); toast.error(d.error || "Failed") }
    } catch { toast.error("Failed") } finally { setCreating(false) }
  }

  const handleAction = async (id: string, action: string) => {
    const token = localStorage.getItem("admin_token")
    const res = await fetch(`/api/v1/admin/resellers/${id}/${action}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Admin action" }) })
    if (res.ok) { toast.success(`${action} done`); load() } else toast.error("Failed")
  }

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold flex items-center gap-2"><Building2 className="w-5 h-5" /> White-Label Resellers ({resellers.length})</h1>
        <Button onClick={() => setShowCreate(!showCreate)}><Plus className="w-4 h-4 mr-2" /> Create Reseller</Button>
      </div>
      {showCreate && (
        <Card className="p-4 space-y-3">
          <div><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="Reseller name..." /></div>
          <div><Label>Custom Domain</Label><Input value={domain} onChange={e => setDomain(e.target.value)} placeholder="admin.reseller.com" /></div>
          <div><Label>Revenue Share %</Label><Input type="number" value={revenueShare} onChange={e => setRevenueShare(e.target.value)} /></div>
          <Button onClick={handleCreate} disabled={creating}>{creating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null} Create</Button>
        </Card>
      )}
      <Card><CardContent className="p-0"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-3">Name</th><th className="text-left p-3">Domain</th><th className="text-left p-3">Revenue Share</th><th className="text-left p-3">Tenants</th><th className="text-left p-3">Status</th><th className="text-left p-3">Actions</th></tr></thead>
        <tbody>{resellers.map(r => (
          <tr key={r.id} className="border-b hover:bg-muted/30">
            <td className="p-3 font-medium">{r.name}</td><td className="p-3">{r.customDomain || "—"}</td>
            <td className="p-3">{r.revenueSharePercent}%</td><td className="p-3">{r.tenantCount || 0}</td>
            <td className="p-3"><Badge variant={r.status === "active" ? "default" : "secondary"}>{r.status}</Badge></td>
            <td className="p-3">{r.status === "active"
              ? <Button size="sm" variant="outline" onClick={() => handleAction(r.id, "suspend")}>Suspend</Button>
              : <Button size="sm" variant="default" onClick={() => handleAction(r.id, "reinstate")}>Reinstate</Button>}</td>
          </tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
