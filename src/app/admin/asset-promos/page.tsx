"use client"
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminAssetPromosPage() {
  const [promos, setPromos] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/asset-promotions?status=pending_review&limit=50", { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setPromos(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">ASSET Promo Review Queue ({promos.length})</h1>
      <Card><CardContent className="p-0 max-h-[600px] overflow-y-auto"><table className="w-full text-sm">
        <thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-3">Title</th><th className="text-left p-3">Tenant</th><th className="text-left p-3">Category</th><th className="text-left p-3">Status</th><th className="text-left p-3">Reach</th></tr></thead>
        <tbody>{promos.map(p => (
          <tr key={p.id} className="border-b hover:bg-muted/30">
            <td className="p-3 font-medium">{p.title}</td><td className="p-3">{p.tenant?.name || "—"}</td>
            <td className="p-3"><Badge variant={p.category === "other" ? "outline" : "destructive"}>{p.category}</Badge></td>
            <td className="p-3"><Badge>{p.status}</Badge></td><td className="p-3">{p.audienceSize || 0}</td></tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
