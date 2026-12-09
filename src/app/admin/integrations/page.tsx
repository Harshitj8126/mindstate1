"use client"
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminIntegrationsPage() {
  const [integrations, setIntegrations] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/integrations", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setIntegrations(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Integrations ({integrations.length})</h1>
      <Card><CardContent className="p-0"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-3">Name</th><th className="text-left p-3">Status</th><th className="text-left p-3">Env Vars</th><th className="text-left p-3">Uptime 24h</th><th className="text-left p-3">Uptime 7d</th></tr></thead>
        <tbody>{integrations.map(i => (
          <tr key={i.name} className="border-b hover:bg-muted/30">
            <td className="p-3 font-medium">{i.name}</td>
            <td className="p-3"><Badge variant={i.status === "up" ? "default" : "destructive"}>{i.status}</Badge></td>
            <td className="p-3">{i.envVarsConfigured ? "✓" : "✗"}</td>
            <td className="p-3">{i.uptime24h}%</td>
            <td className="p-3">{i.uptime7d}%</td>
          </tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
