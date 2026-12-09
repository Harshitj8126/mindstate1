"use client"
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminReportsPage() {
  const [reports, setReports] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/reports/scheduled?limit=50", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setReports(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Reports ({reports.length})</h1>
      <Card><CardContent className="p-0"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-3">Name</th><th className="text-left p-3">Type</th><th className="text-left p-3">Format</th><th className="text-left p-3">Status</th><th className="text-left p-3">Next Run</th></tr></thead>
        <tbody>{reports.map(r => (
          <tr key={r.id} className="border-b hover:bg-muted/30">
            <td className="p-3 font-medium">{r.name}</td><td className="p-3">{r.reportType}</td>
            <td className="p-3">{r.format}</td><td className="p-3"><Badge variant={r.isActive ? "default" : "secondary"}>{r.isActive ? "Active" : "Paused"}</Badge></td>
            <td className="p-3">{r.nextRunAt ? new Date(r.nextRunAt).toLocaleString("en-IN") : "—"}</td>
          </tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
