"use client"
import { useEffect, useState } from "react"
import { Loader2, IndianRupee, CreditCard, RefreshCw } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { toast } from "sonner"
import { useRouter } from "next/navigation"

export default function AdminBillingPage() {
  const router = useRouter()
  const [subscriptions, setSubscriptions] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [refunds, setRefunds] = useState<any[]>([])

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    Promise.all([
      fetch("/api/v1/admin/billing/subscriptions?limit=10", { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()),
      fetch("/api/v1/admin/billing/refunds?status=pending&limit=5", { headers: { Authorization: `Bearer ${token}` } }).then(r => r.json()),
    ]).then(([subs, refs]) => { setSubscriptions(subs.rows || []); setRefunds(refs.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load billing"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Billing Dashboard</h1>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><IndianRupee className="w-4 h-4" /> Subscriptions</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">{subscriptions.length}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><RefreshCw className="w-4 h-4" /> Pending Refunds</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">{refunds.length}</p></CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm flex items-center gap-2"><CreditCard className="w-4 h-4" /> Active Plans</CardTitle></CardHeader>
          <CardContent><p className="text-2xl font-bold">{subscriptions.filter(s => s.status === "active").length}</p></CardContent></Card>
      </div>
      <Card><CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="bg-muted/50"><tr><th className="text-left p-3">Tenant</th><th className="text-left p-3">Plan</th><th className="text-left p-3">Status</th><th className="text-left p-3">Amount</th></tr></thead>
          <tbody>{subscriptions.map(s => (
            <tr key={s.id} className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => router.push(`/admin/billing/subscriptions/${s.id}`)}>
              <td className="p-3">{s.tenant?.name}</td><td className="p-3">{s.plan}</td><td className="p-3">{s.status}</td><td className="p-3">₹{s.amount}</td>
            </tr>))}</tbody>
        </table></CardContent></Card>
    </div>
  )
}
