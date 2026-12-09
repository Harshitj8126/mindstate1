"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Search } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"

export default function AdminTenantsPage() {
  const router = useRouter()
  const [tenants, setTenants] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")

  const load = (searchVal?: string) => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    const qs = new URLSearchParams({ limit: "50", offset: "0" })
    if (searchVal) qs.set("search", searchVal)
    fetch(`/api/v1/admin/tenants?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => { setTenants(d.rows || []); setTotal(d.total || 0) })
      .catch(() => toast.error("Failed to load tenants"))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Tenants ({total})</h1>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && load(search)}
              placeholder="Search by name, email, GSTIN..."
              className="pl-8 w-64"
            />
          </div>
          <Button onClick={() => load(search)}>Search</Button>
        </div>
      </div>
      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="text-left p-3">Name</th>
                  <th className="text-left p-3">Type</th>
                  <th className="text-left p-3">Plan</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-left p-3">Profile</th>
                  <th className="text-left p-3">City</th>
                  <th className="text-left p-3">Last Login</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((t) => (
                  <tr
                    key={t.id}
                    className="border-b hover:bg-muted/30 cursor-pointer"
                    onClick={() => router.push(`/admin/tenants/${t.id}`)}
                  >
                    <td className="p-3 font-medium">{t.name}</td>
                    <td className="p-3"><Badge variant="outline">{t.businessType}</Badge></td>
                    <td className="p-3">{t.planTier}</td>
                    <td className="p-3">
                      <Badge variant={t.status === "active" ? "default" : "secondary"}>{t.status}</Badge>
                    </td>
                    <td className="p-3">{t.profileComplete ? "✓" : "⚠"}</td>
                    <td className="p-3">{t.city || "—"}</td>
                    <td className="p-3">{t.lastLogin ? new Date(t.lastLogin).toLocaleDateString("en-IN") : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
