"use client"

import { useEffect, useState } from "react"
import { Loader2, Download } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminAuditLogPage() {
  const [rows, setRows] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const token = localStorage.getItem("admin_token")
    fetch("/api/v1/admin/audit-log?limit=100", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => { setRows(d.rows || []); setTotal(d.total || 0) })
      .catch(() => toast.error("Failed to load audit log"))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Audit Log ({total})</h1>
      </div>
      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-left p-3">Admin</th>
                <th className="text-left p-3">Action</th>
                <th className="text-left p-3">Target</th>
                <th className="text-left p-3">Reason</th>
                <th className="text-left p-3">IP</th>
                <th className="text-left p-3">Date</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b">
                  <td className="p-3">{r.adminUser?.name || r.adminUserId}</td>
                  <td className="p-3"><Badge variant="outline">{r.actionType}</Badge></td>
                  <td className="p-3">{r.targetType}:{r.targetId || "—"}</td>
                  <td className="p-3 text-xs text-muted-foreground">{r.reason || "—"}</td>
                  <td className="p-3 text-xs">{r.ip || "—"}</td>
                  <td className="p-3 text-xs">{new Date(r.createdAt).toLocaleString("en-IN")}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground">No audit log entries</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  )
}
