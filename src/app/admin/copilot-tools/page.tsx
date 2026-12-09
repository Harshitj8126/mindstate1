"use client"
import { useEffect, useState } from "react"
import { Loader2, Search } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"

export default function AdminCopilotToolsPage() {
  const [tools, setTools] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")

  const load = (searchVal?: string) => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    const qs = new URLSearchParams({ limit: "100" })
    if (searchVal) qs.set("search", searchVal)
    fetch(`/api/v1/admin/copilot/tools?${qs.toString()}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setTools(d.rows || []); setTotal(d.total || 0); setLoading(false) })
      .catch(() => { toast.error("Failed to load tools"); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Copilot Tools ({total})</h1>
      <div className="flex items-center gap-2">
        <div className="relative"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === "Enter" && load(search)} placeholder="Search tools..." className="pl-8 w-64" /></div>
        <Button onClick={() => load(search)}>Search</Button>
      </div>
      {loading ? <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
        <Card><CardContent className="p-0 max-h-[600px] overflow-y-auto"><table className="w-full text-sm">
          <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-3">Slug</th><th className="text-left p-3">Name</th><th className="text-left p-3">Vertical</th><th className="text-left p-3">Destructive</th><th className="text-left p-3">Confirm</th><th className="text-left p-3">Enabled</th></tr></thead>
          <tbody>{tools.map(t => (
            <tr key={t.slug} className="border-b hover:bg-muted/30">
              <td className="p-3 font-mono text-xs">{t.slug}</td><td className="p-3">{t.name}</td>
              <td className="p-3">{t.vertical ? <Badge variant="outline">{t.vertical}</Badge> : <Badge variant="secondary">cross</Badge>}</td>
              <td className="p-3">{t.destructive ? "⚠️" : "—"}</td><td className="p-3">{t.requiresConfirmation ? "✓" : "—"}</td>
              <td className="p-3"><Badge variant={t.enabled ? "default" : "secondary"}>{t.enabled ? "On" : "Off"}</Badge></td></tr>))}</tbody>
        </table></CardContent></Card>
      )}
    </div>
  )
}
