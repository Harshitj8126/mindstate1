"use client"
import { useEffect, useState } from "react"
import { Loader2, TrendingUp, Users, AlertCircle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/analytics?range=30d", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setData(d); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Platform Analytics</h1>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><TrendingUp className="w-4 h-4" /> MRR</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">₹{(data?.mrr || 0).toLocaleString("en-IN")}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><TrendingUp className="w-4 h-4" /> ARR</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">₹{((data?.arr || 0) / 100000).toFixed(1)}L</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><Users className="w-4 h-4" /> Active Tenants</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">{data?.activeTenants || 0}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><AlertCircle className="w-4 h-4" /> Churn</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">{(data?.churnRate || 0).toFixed(1)}%</p></CardContent></Card>
      </div>
    </div>
  )
}
