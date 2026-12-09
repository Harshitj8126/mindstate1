"use client"
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"
import { useRouter } from "next/navigation"

export default function AdminOnboardingPage() {
  const router = useRouter()
  const [tenants, setTenants] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/onboarding?limit=50", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setTenants(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Onboarding ({tenants.length})</h1>
      <Card><CardContent className="p-0">
        <table className="w-full text-sm">
          <thead className="bg-muted/50"><tr><th className="text-left p-3">Tenant</th><th className="text-left p-3">Type</th><th className="text-left p-3">Completion</th><th className="text-left p-3">Signed Up</th></tr></thead>
          <tbody>{tenants.map(t => (
            <tr key={t.id} className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => router.push(`/admin/onboarding/${t.id}`)}>
              <td className="p-3 font-medium">{t.name}</td><td className="p-3"><Badge variant="outline">{t.businessType}</Badge></td>
              <td className="p-3"><div className="flex items-center gap-2"><div className="w-20 h-2 bg-gray-200 rounded"><div className="h-2 rounded bg-primary" style={{ width: `${t.completionPct}%` }} /></div>{t.completionPct}%</div></td>
              <td className="p-3 text-xs">{new Date(t.createdAt).toLocaleDateString("en-IN")}</td>
            </tr>))}</tbody>
        </table></CardContent></Card>
    </div>
  )
}
