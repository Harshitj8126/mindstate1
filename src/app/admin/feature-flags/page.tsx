"use client"
import { useEffect, useState } from "react"
import { Loader2, Flag, AlertCircle } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"

export default function AdminFeatureFlagsPage() {
  const [flags, setFlags] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = () => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/feature-flags?limit=100", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setFlags(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  const handleKill = async (slug: string) => {
    if (!confirm(`Kill switch for ${slug}? This will disable the flag for ALL tenants.`)) return
    const token = localStorage.getItem("admin_token")
    const res = await fetch(`/api/v1/admin/feature-flags/${slug}/kill`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) { toast.success(`Kill switch activated for ${slug}`); load() } else toast.error("Failed")
  }

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Feature Flags ({flags.length})</h1>
      <Card><CardContent className="p-0"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-3">Flag Slug</th><th className="text-left p-3">Enabled Tenants</th><th className="text-left p-3">Adoption</th><th className="text-left p-3">Actions</th></tr></thead>
        <tbody>{flags.map(f => (
          <tr key={f.slug} className="border-b hover:bg-muted/30">
            <td className="p-3 font-mono text-xs">{f.slug}</td>
            <td className="p-3">{f.enabledCount || 0}</td>
            <td className="p-3">{f.totalTenants > 0 ? Math.round((f.enabledCount / f.totalTenants) * 100) : 0}%</td>
            <td className="p-3"><Button size="sm" variant="destructive" onClick={() => handleKill(f.slug)}><AlertCircle className="w-3 h-3 mr-1" /> Kill</Button></td>
          </tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
