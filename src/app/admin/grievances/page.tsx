"use client"
import { useEffect, useState } from "react"
import { Loader2, AlertCircle, ShieldCheck, Clock } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

export default function AdminGrievancesPage() {
  const [loading, setLoading] = useState(true)
  const [grievances, setGrievances] = useState<any[]>([])
  const [dashboard, setDashboard] = useState<any>(null)
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/admin/grievances?limit=50", { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      fetch("/api/v1/admin/grievances/sla-dashboard", { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
    ]).then(([g, d]) => { setGrievances(g.rows || []); setDashboard(d); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])

  if (loading) return <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin" /></div>

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold flex items-center gap-2"><AlertCircle className="w-6 h-6" /> Grievances</h1>

      {dashboard && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-blue-600">{dashboard.totalOpen || 0}</p><p className="text-xs text-muted-foreground">Open</p></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-green-600">{dashboard.totalResolved || 0}</p><p className="text-xs text-muted-foreground">Resolved</p></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-red-600">{dashboard.totalEscalated || 0}</p><p className="text-xs text-muted-foreground">Escalated</p></CardContent></Card>
          <Card><CardContent className="p-4 text-center"><p className="text-2xl font-bold text-amber-600">{dashboard.avgSlaCompliancePct?.toFixed(1) || 0}%</p><p className="text-xs text-muted-foreground">SLA Compliance</p></CardContent></Card>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-sm">All Grievances ({grievances.length})</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[600px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left p-3 font-medium">Consumer</th>
                  <th className="text-left p-3 font-medium">Category</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-left p-3 font-medium">SLA</th>
                  <th className="text-left p-3 font-medium">Filed</th>
                  <th className="text-center p-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {grievances.map((g) => (
                  <tr key={g.id} className="border-b hover:bg-muted/30">
                    <td className="p-3">{g.consumerName}</td>
                    <td className="p-3"><Badge variant="outline" className="text-xs">{g.category}</Badge></td>
                    <td className="p-3"><Badge variant={g.status === "escalated" ? "destructive" : g.status === "resolved" ? "default" : "secondary"}>{g.status}</Badge></td>
                    <td className="p-3">{g.slaBreachAcknowledged || g.slaBreachResolved ? <Badge variant="destructive" className="text-xs">Breached</Badge> : <Badge variant="outline" className="text-xs text-green-600">OK</Badge>}</td>
                    <td className="p-3 text-xs">{new Date(g.createdAt).toLocaleDateString("en-IN")}</td>
                    <td className="p-3 text-center"><Button size="sm" variant="ghost" onClick={async () => { await fetch(`/api/v1/admin/grievances/${g.id}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Manual escalation" }) }); window.location.reload() }}>Escalate</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
