"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  Loader2, Key, Plus, RefreshCw, Ban, AlertCircle, CheckCircle, XCircle,
  Search, Activity, IndianRupee, Zap, Gauge, Bell, ChevronRight,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { toast } from "sonner"

type KeyRow = {
  id: string
  name: string
  keyPrefix: string
  status: string
  tenant?: { name: string; planTier: string; businessType: string }
  tenantId: string
  callsToday: number
  costTodayPaise: number
  costThisMonthPaise: number
  quotaUsagePercent: number
  monthlySpendCapPaise: number
  errorRate24h: number
  latencyP95Ms: number
  lastCallAt: string | null
  expiresAt: string | null
  createdAt: string
}

type HealthDashboard = {
  healthy: number
  degraded: number
  down: number
  rateLimited: number
  quotaExceeded: number
  expired: number
  total: number
}

type AlertRow = {
  id: string
  apiKeyId: string
  alertType: string
  severity: string
  title: string
  body: string | null
  status: string
  createdAt: string
}

export default function AdminApiKeysPage() {
  const router = useRouter()
  const [keys, setKeys] = useState<KeyRow[]>([])
  const [health, setHealth] = useState<HealthDashboard | null>(null)
  const [alerts, setAlerts] = useState<AlertRow[]>([])
  const [loading, setLoading] = useState(true)
  const [showProvision, setShowProvision] = useState(false)
  const [provisioning, setProvisioning] = useState(false)
  const [newKey, setNewKey] = useState<string | null>(null)
  // filters
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [tenantSearch, setTenantSearch] = useState<string>("")
  const [minQuota, setMinQuota] = useState<string>("")
  const [offset, setOffset] = useState(0)
  const limit = 50
  // provision form
  const [provTenantId, setProvTenantId] = useState("")
  const [provName, setProvName] = useState("Primary")
  const [provPerMin, setProvPerMin] = useState("60")
  const [provPerHour, setProvPerHour] = useState("3600")
  const [provPerDay, setProvPerDay] = useState("50000")
  const [provCap, setProvCap] = useState("100000")
  // bulk ops
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkLoading, setBulkLoading] = useState(false)

  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  const load = () => {
    setLoading(true)
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) })
    if (statusFilter !== "all") qs.set("status", statusFilter)
    if (tenantSearch) qs.set("tenantId", tenantSearch)
    if (minQuota) qs.set("minQuotaUsage", minQuota)
    Promise.all([
      fetch(`/api/v1/admin/api-keys?${qs.toString()}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      fetch(`/api/v1/admin/api-keys/health-dashboard`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      fetch(`/api/v1/admin/api-keys/alerts?status=active&limit=10`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
    ])
      .then(([keysData, healthData, alertsData]) => {
        setKeys(keysData.rows || [])
        setHealth(healthData)
        setAlerts(alertsData.rows || [])
        setLoading(false)
      })
      .catch(() => {
        toast.error("Failed to load API keys")
        setLoading(false)
      })
  }

  useEffect(() => {
    load()
  }, [offset, statusFilter])

  const handleProvision = async () => {
    if (!provTenantId.trim()) {
      toast.error("Tenant ID is required")
      return
    }
    setProvisioning(true)
    try {
      const res = await fetch("/api/v1/admin/api-keys/provision", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: provTenantId,
          name: provName,
          rateLimitPerMin: Number(provPerMin) || 60,
          rateLimitPerHour: Number(provPerHour) || 3600,
          rateLimitPerDay: Number(provPerDay) || 50000,
          monthlySpendCapPaise: Number(provCap) || 100000,
        }),
      })
      const data = await res.json()
      if (res.ok) {
        toast.success("API key provisioned successfully!")
        setNewKey(data.plaintextKey)
        setShowProvision(false)
        setProvTenantId("")
        setProvName("Primary")
        load()
      } else toast.error(data.error || "Failed to provision key")
    } catch {
      toast.error("Failed to provision key")
    } finally {
      setProvisioning(false)
    }
  }

  const handleAction = async (id: string, action: string, body?: any) => {
    const res = await fetch(`/api/v1/admin/api-keys/${id}/${action}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.ok) {
      if (action === "rotate") {
        const data = await res.json()
        setNewKey(data.plaintextKey)
        toast.success("Key rotated — new key shown above")
      } else {
        toast.success(`${action} completed`)
      }
      load()
    } else {
      const data = await res.json().catch(() => ({}))
      toast.error(data.error || `Failed to ${action}`)
    }
  }

  const handleRevoke = async (id: string) => {
    if (!confirm("Revoke this key immediately? This cannot be undone.")) return
    const res = await fetch(`/api/v1/admin/api-keys/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Revoked via admin panel" }),
    })
    if (res.ok) {
      toast.success("Key revoked")
      load()
    } else {
      toast.error("Failed to revoke key")
    }
  }

  const handleBulk = async (action: "bulk-rotate" | "bulk-update-caps" | "bulk-revoke") => {
    setBulkLoading(true)
    const body: any = {}
    if (action === "bulk-rotate") body.filters = { status: "active" }
    if (action === "bulk-update-caps") {
      const capStr = prompt("Enter new monthly spend cap (in paise):", "100000")
      if (!capStr) { setBulkLoading(false); return }
      body.filters = { status: "active" }
      body.newCapPaise = Number(capStr)
    }
    if (action === "bulk-revoke") body.reason = "Bulk revoke via admin panel"
    try {
      const res = await fetch(`/api/v1/admin/api-keys/${action}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (res.ok) {
        toast.success(`Bulk operation complete: ${JSON.stringify(data)}`)
        load()
      } else toast.error(data.error || "Bulk operation failed")
    } finally {
      setBulkLoading(false)
    }
  }

  const formatINR = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`

  const healthCards = [
    { label: "Healthy", value: health?.healthy || 0, icon: CheckCircle, color: "text-green-600", bg: "bg-green-50 border-green-200" },
    { label: "Degraded", value: health?.degraded || 0, icon: AlertCircle, color: "text-yellow-600", bg: "bg-yellow-50 border-yellow-200" },
    { label: "Down", value: health?.down || 0, icon: XCircle, color: "text-red-600", bg: "bg-red-50 border-red-200" },
    { label: "Rate Limited", value: health?.rateLimited || 0, icon: Gauge, color: "text-orange-600", bg: "bg-orange-50 border-orange-200" },
    { label: "Quota Exceeded", value: health?.quotaExceeded || 0, icon: AlertCircle, color: "text-purple-600", bg: "bg-purple-50 border-purple-200" },
    { label: "Expired", value: health?.expired || 0, icon: XCircle, color: "text-gray-600", bg: "bg-gray-50 border-gray-200" },
  ]

  if (loading) {
    return (
      <div className="flex justify-center items-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  const totalCostToday = keys.reduce((s, k) => s + (k.costTodayPaise || 0), 0)
  const totalCostMonth = keys.reduce((s, k) => s + (k.costThisMonthPaise || 0), 0)
  const totalCallsToday = keys.reduce((s, k) => s + (k.callsToday || 0), 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Key className="w-6 h-6" /> API Key Management
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Provision, monitor, rotate, and revoke ZAI SDK API keys per tenant. {health?.total || 0} keys tracked.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setBulkOpen(!bulkOpen)}>
            <Activity className="w-4 h-4 mr-2" /> Bulk Ops
          </Button>
          <Button onClick={() => setShowProvision(!showProvision)}>
            <Plus className="w-4 h-4 mr-2" /> Provision Key
          </Button>
        </div>
      </div>

      {/* Health Dashboard Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {healthCards.map((hc) => (
          <Card key={hc.label} className={`${hc.bg} border`}>
            <CardContent className="p-4 text-center">
              <hc.icon className={`w-6 h-6 mx-auto mb-2 ${hc.color}`} />
              <p className="text-2xl font-bold">{hc.value}</p>
              <p className="text-xs text-muted-foreground mt-1">{hc.label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-blue-50 p-3 rounded-lg"><IndianRupee className="w-5 h-5 text-blue-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Total Cost Today</p>
              <p className="text-xl font-bold">{formatINR(totalCostToday)}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-purple-50 p-3 rounded-lg"><IndianRupee className="w-5 h-5 text-purple-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Total Cost This Month</p>
              <p className="text-xl font-bold">{formatINR(totalCostMonth)}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center gap-3">
            <div className="bg-green-50 p-3 rounded-lg"><Zap className="w-5 h-5 text-green-600" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Calls Today (across all keys)</p>
              <p className="text-xl font-bold">{totalCallsToday.toLocaleString("en-IN")}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* New Key Alert — shown once after provision/rotate */}
      {newKey && (
        <Card className="border-green-500 bg-green-50">
          <CardContent className="p-4">
            <p className="text-sm font-medium text-green-700 mb-2">
              ✓ New API Key Created — Copy it now (shown only once):
            </p>
            <Input readOnly value={newKey} className="font-mono text-xs bg-white" />
            <div className="flex gap-2 mt-3">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(newKey)}>
                Copy to clipboard
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setNewKey(null)}>
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active Alerts Panel */}
      {alerts.length > 0 && (
        <Card className="border-amber-200 bg-amber-50">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600" /> Active Alerts ({alerts.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {alerts.slice(0, 5).map((a) => (
              <div key={a.id} className="flex items-start justify-between gap-2 text-sm bg-white p-2 rounded border">
                <div>
                  <Badge
                    variant={a.severity === "critical" ? "destructive" : a.severity === "warning" ? "default" : "secondary"}
                    className="mr-2"
                  >
                    {a.severity}
                  </Badge>
                  <span className="font-medium">{a.title}</span>
                  {a.body && <p className="text-xs text-muted-foreground mt-1">{a.body}</p>}
                </div>
                <span className="text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString("en-IN")}</span>
              </div>
            ))}
            {alerts.length > 5 && (
              <p className="text-xs text-muted-foreground">+ {alerts.length - 5} more alerts</p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Provision Dialog */}
      {showProvision && (
        <Card className="border-primary">
          <CardHeader>
            <CardTitle className="text-base">Provision New API Key</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="prov-tenant">Tenant ID *</Label>
                <Input id="prov-tenant" value={provTenantId} onChange={(e) => setProvTenantId(e.target.value)} placeholder="Tenant ID (cuid)" />
              </div>
              <div>
                <Label htmlFor="prov-name">Key Name</Label>
                <Input id="prov-name" value={provName} onChange={(e) => setProvName(e.target.value)} placeholder="Primary" />
              </div>
              <div>
                <Label htmlFor="prov-permin">Rate Limit / min</Label>
                <Input id="prov-permin" type="number" value={provPerMin} onChange={(e) => setProvPerMin(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="prov-perhour">Rate Limit / hour</Label>
                <Input id="prov-perhour" type="number" value={provPerHour} onChange={(e) => setProvPerHour(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="prov-perday">Rate Limit / day</Label>
                <Input id="prov-perday" type="number" value={provPerDay} onChange={(e) => setProvPerDay(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="prov-cap">Monthly Spend Cap (paise)</Label>
                <Input id="prov-cap" type="number" value={provCap} onChange={(e) => setProvCap(e.target.value)} />
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <Button onClick={handleProvision} disabled={provisioning}>
                {provisioning && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Provision Key
              </Button>
              <Button variant="ghost" onClick={() => setShowProvision(false)}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Bulk Operations */}
      {bulkOpen && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Bulk Operations (Super Admin)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={bulkLoading} onClick={() => handleBulk("bulk-rotate")}>
              <RefreshCw className="w-4 h-4 mr-2" /> Rotate All Active Keys
            </Button>
            <Button variant="outline" disabled={bulkLoading} onClick={() => handleBulk("bulk-update-caps")}>
              <Gauge className="w-4 h-4 mr-2" /> Update All Spend Caps
            </Button>
            <Button variant="destructive" disabled={bulkLoading} onClick={() => handleBulk("bulk-revoke")}>
              <Ban className="w-4 h-4 mr-2" /> Revoke All Active Keys
            </Button>
            <Separator orientation="vertical" className="h-8" />
            <Button variant="outline" disabled={bulkLoading} onClick={load}>
              <RefreshCw className="w-4 h-4 mr-2" /> Refresh
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <Label className="text-xs">Status</Label>
              <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setOffset(0) }}>
                <SelectTrigger><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="rotating">Rotating</SelectItem>
                  <SelectItem value="retired">Retired</SelectItem>
                  <SelectItem value="revoked">Revoked</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Tenant ID / Name search</Label>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder="Search by tenant ID..."
                  value={tenantSearch}
                  onChange={(e) => setTenantSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { setOffset(0); load() } }}
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Min Quota Usage %</Label>
              <Input
                type="number"
                placeholder="e.g. 80"
                value={minQuota}
                onChange={(e) => setMinQuota(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { setOffset(0); load() } }}
              />
            </div>
            <div className="flex items-end gap-2">
              <Button onClick={() => { setOffset(0); load() }} className="flex-1">
                <Search className="w-4 h-4 mr-2" /> Apply Filters
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Keys Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">All API Keys ({keys.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[700px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 sticky top-0 z-10">
                <tr>
                  <th className="text-left p-3 font-medium">Tenant</th>
                  <th className="text-left p-3 font-medium">Name</th>
                  <th className="text-left p-3 font-medium">Key Prefix</th>
                  <th className="text-left p-3 font-medium">Status</th>
                  <th className="text-right p-3 font-medium">Calls Today</th>
                  <th className="text-right p-3 font-medium">Cost Today</th>
                  <th className="text-left p-3 font-medium">Quota Usage</th>
                  <th className="text-right p-3 font-medium">Error Rate</th>
                  <th className="text-right p-3 font-medium">P95 Latency</th>
                  <th className="text-left p-3 font-medium">Last Call</th>
                  <th className="text-center p-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {keys.length === 0 && (
                  <tr><td colSpan={11} className="p-8 text-center text-muted-foreground">No API keys found. Click "Provision Key" to create one.</td></tr>
                )}
                {keys.map((k) => (
                  <tr key={k.id} className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => router.push(`/admin/api-keys/${k.id}`)}>
                    <td className="p-3">
                      <div className="font-medium">{k.tenant?.name || "Unknown"}</div>
                      <div className="text-xs text-muted-foreground">{k.tenant?.planTier || "—"}</div>
                    </td>
                    <td className="p-3">{k.name}</td>
                    <td className="p-3 font-mono text-xs">{k.keyPrefix}…</td>
                    <td className="p-3">
                      <Badge
                        variant={k.status === "active" ? "default" : k.status === "rotating" ? "secondary" : "destructive"}
                      >
                        {k.status}
                      </Badge>
                    </td>
                    <td className="p-3 text-right">{(k.callsToday || 0).toLocaleString("en-IN")}</td>
                    <td className="p-3 text-right">{formatINR(k.costTodayPaise || 0)}</td>
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <Progress
                          value={Math.min(100, k.quotaUsagePercent || 0)}
                          className="w-16 h-2"
                          indicatorClassName={
                            (k.quotaUsagePercent || 0) > 80 ? "bg-red-500" :
                            (k.quotaUsagePercent || 0) > 50 ? "bg-yellow-500" : "bg-green-500"
                          }
                        />
                        <span className="text-xs">{(k.quotaUsagePercent || 0).toFixed(0)}%</span>
                      </div>
                    </td>
                    <td className="p-3 text-right">
                      <span className={(k.errorRate24h || 0) > 10 ? "text-red-600 font-medium" : ""}>
                        {(k.errorRate24h || 0).toFixed(1)}%
                      </span>
                    </td>
                    <td className="p-3 text-right">{(k.latencyP95Ms || 0).toLocaleString("en-IN")}ms</td>
                    <td className="p-3 text-xs text-muted-foreground">
                      {k.lastCallAt ? new Date(k.lastCallAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }) : "Never"}
                    </td>
                    <td className="p-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex gap-1 justify-center">
                        {k.status === "active" && (
                          <>
                            <Button size="sm" variant="outline" title="Rotate" onClick={() => handleAction(k.id, "rotate")}>
                              <RefreshCw className="w-3 h-3" />
                            </Button>
                            <Button size="sm" variant="destructive" title="Revoke" onClick={() => handleRevoke(k.id)}>
                              <Ban className="w-3 h-3" />
                            </Button>
                          </>
                        )}
                        <Button size="sm" variant="ghost" title="View detail" onClick={() => router.push(`/admin/api-keys/${k.id}`)}>
                          <ChevronRight className="w-4 h-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Pagination */}
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Showing {keys.length} keys (offset {offset})
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            Previous
          </Button>
          <Button variant="outline" size="sm" disabled={keys.length < limit} onClick={() => setOffset(offset + limit)}>
            Next
          </Button>
        </div>
      </div>
    </div>
  )
}
