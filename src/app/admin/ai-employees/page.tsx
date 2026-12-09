"use client"
import { useEffect, useState } from "react"
import { Loader2, TrendingUp, Activity, Brain } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminAiEmployeesPage() {
  const [roi, setRoi] = useState<any>(null)
  const [budgets, setBudgets] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    Promise.all([
      fetch("/api/v1/admin/ai-employees/roi", { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()),
      fetch("/api/v1/admin/ai-employees/budget", { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()),
    ]).then(([r, b]) => { setRoi(r); setBudgets(b.tenants || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">AI Employees</h1>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Total Savings</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">₹{(roi?.totalSavings || 0).toLocaleString("en-IN")}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><Brain className="w-4 h-4" /> AI Cost</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">₹{(roi?.totalAiCost || 0).toLocaleString("en-IN")}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><Activity className="w-4 h-4" /> ROI Multiple</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">{roi?.roiMultiple || 0}x</p></CardContent></Card>
      </div>
      {roi?.perRole && (
        <Card><CardHeader><CardTitle className="text-sm">Per-Role ROI</CardTitle></CardHeader>
          <CardContent className="p-0"><table className="w-full text-sm">
            <thead className="bg-muted/50"><tr><th className="text-left p-3">Role</th><th className="text-left p-3">Actions</th><th className="text-left p-3">Savings</th><th className="text-left p-3">Cost</th></tr></thead>
            <tbody>{roi.perRole.map((r: any) => (
              <tr key={r.roleId} className="border-b"><td className="p-3"><Badge variant="outline">{r.roleId}</Badge></td><td className="p-3">{r.count}</td><td className="p-3">₹{r.rupeesSaved.toLocaleString("en-IN")}</td><td className="p-3">₹{r.costInr.toLocaleString("en-IN")}</td></tr>))}</tbody>
          </table></CardContent></Card>
      )}
      {budgets.length > 0 && (
        <Card><CardHeader><CardTitle className="text-sm">Budget Enforcement</CardTitle></CardHeader>
          <CardContent className="p-0"><table className="w-full text-sm">
            <thead className="bg-muted/50"><tr><th className="text-left p-3">Tenant</th><th className="text-left p-3">% Used</th><th className="text-left p-3">Tokens Used</th></tr></thead>
            <tbody>{budgets.map((b: any) => (
              <tr key={b.tenantId} className="border-b"><td className="p-3">{b.tenantName || b.tenantId.slice(0, 8)}</td>
                <td className="p-3"><Badge variant={b.percentUsed > 80 ? "destructive" : "secondary"}>{b.percentUsed}%</Badge></td>
                <td className="p-3">{b.usedTokens.toLocaleString()} / {b.budgetTokens.toLocaleString()}</td></tr>))}</tbody>
          </table></CardContent></Card>
      )}
    </div>
  )
}
