"use client"

import { useEffect, useState } from "react"
import { Loader2, TrendingUp, Users, MessageSquare, IndianRupee, AlertCircle } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { toast } from "sonner"

export default function AdminDashboardPage() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/dashboard", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => toast.error("Failed to load dashboard"))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
  if (!data) return <div className="text-center text-muted-foreground p-8">Failed to load dashboard</div>

  const cards = [
    { label: "MRR", value: `₹${(data.mrr || 0).toLocaleString("en-IN")}`, icon: IndianRupee },
    { label: "ARR", value: `₹${((data.arr || 0) / 100000).toFixed(1)}L`, icon: TrendingUp },
    { label: "Active Tenants", value: data.activeTenants || 0, icon: Users },
    { label: "Trial Tenants", value: data.trialTenants || 0, icon: Users },
    { label: "Query Volume (24h)", value: data.queryVolume24h || 0, icon: MessageSquare },
    { label: "Pending Approvals", value: data.pendingApprovals || 0, icon: AlertCircle },
  ]

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Super Admin Dashboard</h1>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((card) => (
          <Card key={card.label}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center justify-between">
                {card.label}
                <card.icon className="w-4 h-4" />
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-bold">{card.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}
