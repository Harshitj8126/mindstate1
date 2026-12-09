"use client"
import { useEffect, useState } from "react"
import { Loader2, AlertTriangle, Plus } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "sonner"

export default function AdminIncidentsPage() {
  const [incidents, setIncidents] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState("")
  const [severity, setSeverity] = useState("sev3")
  const [creating, setCreating] = useState(false)

  const load = () => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/incidents?limit=50", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setIncidents(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    if (!title.trim()) return
    setCreating(true)
    const token = localStorage.getItem("admin_token")
    try {
      const res = await fetch("/api/v1/admin/incidents", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title, severity }),
      })
      if (res.ok) { toast.success("Incident created"); setShowCreate(false); setTitle(""); load() }
      else { const d = await res.json(); toast.error(d.error || "Failed") }
    } catch { toast.error("Failed") } finally { setCreating(false) }
  }

  const handleAction = async (id: string, action: string) => {
    const token = localStorage.getItem("admin_token")
    const res = await fetch(`/api/v1/admin/incidents/${id}/${action}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) { toast.success(`${action} done`); load() } else toast.error(`Failed to ${action}`)
  }

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Incidents ({incidents.length})</h1>
        <Button onClick={() => setShowCreate(!showCreate)}><Plus className="w-4 h-4 mr-2" /> Create Incident</Button>
      </div>
      {showCreate && (
        <Card className="p-4 space-y-3">
          <div><Label>Title</Label><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Incident title..." /></div>
          <div><Label>Severity</Label>
            <Select value={severity} onValueChange={setSeverity}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="sev1">SEV1</SelectItem><SelectItem value="sev2">SEV2</SelectItem><SelectItem value="sev3">SEV3</SelectItem></SelectContent>
            </Select>
          </div>
          <Button onClick={handleCreate} disabled={creating}>{creating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null} Create</Button>
        </Card>
      )}
      <Card><CardContent className="p-0"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-3">Title</th><th className="text-left p-3">Severity</th><th className="text-left p-3">Status</th><th className="text-left p-3">CERT-In</th><th className="text-left p-3">Actions</th></tr></thead>
        <tbody>{incidents.map(i => (
          <tr key={i.id} className="border-b hover:bg-muted/30">
            <td className="p-3 font-medium">{i.title}</td>
            <td className="p-3"><Badge variant={i.severity === "sev1" ? "destructive" : "secondary"}>{i.severity}</Badge></td>
            <td className="p-3"><Badge>{i.status}</Badge></td>
            <td className="p-3">{i.certInTimer?.breached ? <Badge variant="destructive"><AlertTriangle className="w-3 h-3 mr-1" />6h breached</Badge> : i.certInReported ? "✓" : "Pending"}</td>
            <td className="p-3">
              {i.status === "investigating" && <Button size="sm" variant="outline" onClick={() => handleAction(i.id, "acknowledge")}>Acknowledge</Button>}
              {i.status !== "resolved" && <Button size="sm" variant="default" className="ml-1" onClick={() => handleAction(i.id, "resolve")}>Resolve</Button>}
              {!i.certInReported && <Button size="sm" variant="outline" className="ml-1" onClick={() => handleAction(i.id, "cert-in-report")}>CERT-In</Button>}
            </td>
          </tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
