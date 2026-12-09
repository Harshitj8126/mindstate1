"use client"
import { useEffect, useState } from "react"
import { Loader2, Search } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import { useRouter } from "next/navigation"

export default function AdminSupportPage() {
  const router = useRouter()
  const [tickets, setTickets] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState("")

  const load = (status?: string) => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    const qs = new URLSearchParams({ limit: "50" })
    if (status) qs.set("status", status)
    fetch(`/api/v1/admin/support/tickets?${qs.toString()}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setTickets(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load tickets"); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  const statusColors: Record<string, string> = { new: "bg-blue-100 text-blue-700", open: "bg-green-100 text-green-700", pending: "bg-yellow-100 text-yellow-700", resolved: "bg-gray-100 text-gray-600", closed: "bg-gray-200 text-gray-500" }
  const priorityColors: Record<string, string> = { urgent: "bg-red-100 text-red-700", high: "bg-orange-100 text-orange-700", medium: "bg-blue-100 text-blue-700", low: "bg-gray-100 text-gray-600" }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Support Tickets</h1>
      <div className="flex gap-2">
        {["", "new", "open", "pending", "resolved"].map(s => (
          <Button key={s || "all"} variant={statusFilter === s ? "default" : "outline"} size="sm"
            onClick={() => { setStatusFilter(s); load(s) }}>
            {s === "" ? "All" : s.charAt(0).toUpperCase() + s.slice(1)}
          </Button>
        ))}
      </div>
      {loading ? <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div> : (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="bg-muted/50"><tr>
                <th className="text-left p-3">Subject</th><th className="text-left p-3">Category</th>
                <th className="text-left p-3">Priority</th><th className="text-left p-3">Status</th>
                <th className="text-left p-3">Assigned</th><th className="text-left p-3">Created</th>
              </tr></thead>
              <tbody>
                {tickets.map(t => (
                  <tr key={t.id} className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => router.push(`/admin/support/${t.id}`)}>
                    <td className="p-3 font-medium">{t.subject}</td>
                    <td className="p-3"><Badge variant="outline">{t.category}</Badge></td>
                    <td className="p-3"><Badge className={priorityColors[t.priority]}>{t.priority}</Badge></td>
                    <td className="p-3"><Badge className={statusColors[t.status]}>{t.status}</Badge></td>
                    <td className="p-3">{t.assignedTo?.name || "Unassigned"}</td>
                    <td className="p-3 text-xs">{new Date(t.createdAt).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
                {!tickets.length && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">No tickets</td></tr>}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
