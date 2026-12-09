"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Loader2, ArrowLeft, RefreshCw, Ban, Clock, AlertTriangle, CheckCircle,
  Activity, IndianRupee, Zap, Gauge, Bell,
} from "lucide-react"
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  BarChart, Bar, Legend,
} from "recharts"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Separator } from "@/components/ui/separator"
import { toast } from "sonner"

export default function AdminApiKeyDetailPage() {
  const params = useParams()
  const router = useRouter()
  const id = params.id as string
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  const [detail, setDetail] = useState<any>(null)
  const [usage, setUsage] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [newKey, setNewKey] = useState<string | null>(null)
  // update limits form
  const [perMin, setPerMin] = useState("")
  const [perHour, setPerHour] = useState("")
  const [perDay, setPerDay] = useState("")
  const [monthlyCap, setMonthlyCap] = useState("")

  const load = () => {
    setLoading(true)
    Promise.all([
      fetch(`/api/v1/admin/api-keys/${id}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
      fetch(`/api/v1/admin/api-keys/${id}/usage`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()),
    ])
      .then(([d, u]) => {
        setDetail(d.apiKey)
        setUsage(u)
        if (d.apiKey) {
          setPerMin(String(d.apiKey.rateLimitPerMin || ""))
          setPerHour(String(d.apiKey.rateLimitPerHour || ""))
          setPerDay(String(d.apiKey.rateLimitPerDay || ""))
          setMonthlyCap(String(d.apiKey.monthlySpendCapPaise || ""))
        }
        setLoading(false)
      })
      .catch(() => {
        toast.error("Failed to load key detail")
        setLoading(false)
      })
  }

  useEffect(() => {
    load()
  }, [id])

  const doAction = async (action: string, body?: any) => {
    setActionLoading(true)
    try {
      const res = await fetch(`/api/v1/admin/api-keys/${id}/${action}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      })
      const data = await res.json()
      if (res.ok) {
        if (action === "rotate") setNewKey(data.plaintextKey)
        toast.success(`${action} completed`)
        load()
      } else toast.error(data.error || `Failed to ${action}`)
    } catch {
      toast.error(`Failed to ${action}`)
    } finally {
      setActionLoading(false)
    }
  }

  const handleRevoke = async () => {
    if (!confirm("Revoke this key immediately? This cannot be undone.")) return
    const res = await fetch(`/api/v1/admin/api-keys/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Revoked via admin panel — key detail page" }),
    })
    if (res.ok) { toast.success("Key revoked"); load() } else toast.error("Failed to revoke")
  }

  const handleUpdateLimits = async () => {
    const patch: any = {}
    if (perMin) patch.rateLimitPerMin = Number(perMin)
    if (perHour) patch.rateLimitPerHour = Number(perHour)
    if (perDay) patch.rateLimitPerDay = Number(perDay)
    if (monthlyCap) patch.monthlySpendCapPaise = Number(monthlyCap)
    const res = await fetch(`/api/v1/admin/api-keys/${id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    })
    if (res.ok) { toast.success("Limits updated"); load() } else toast.error("Failed to update limits")
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center p-12">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!detail) {
    return <div className="text-center text-muted-foreground p-12">API key not found</div>
  }

  const formatINR = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`

  // Build chart data from recent calls (last 100)
  const callsByDay = new Map<string, { calls: number; tokens: number; cost: number }>()
  for (const c of detail.recentCalls || []) {
    const d = new Date(c.createdAt)
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    const e = callsByDay.get(k) || { calls: 0, tokens: 0, cost: 0 }
    e.calls += 1
    e.tokens += c.totalTokens || 0
    e.cost += c.costPaise || 0
    callsByDay.set(k, e)
  }
  const chartData = Array.from(callsByDay.entries())
    .map(([date, v]) => ({ date, ...v, costINR: v.cost / 100 }))
    .sort((a, b) => a.date.localeCompare(b.date))

  // Build latency data from health snapshots
  const latencyData = (detail.healthSnapshots || []).map((h: any) => ({
    time: new Date(h.snapshotAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
    p95: h.p95LatencyMs,
    avg: h.avgLatencyMs,
  })).reverse()

  // Build error rate data from health snapshots
  const errorData = (detail.healthSnapshots || []).map((h: any) => ({
    time: new Date(h.snapshotAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
    errorRate: h.errorRate,
  })).reverse()

  const healthStatus = detail.errorRate24h > 50 ? "down" : detail.errorRate24h > 10 ? "degraded" : "healthy"

  return (
    <div className="space-y-6">
      <Button variant="ghost" onClick={() => router.push("/admin/api-keys")}>
        <ArrowLeft className="w-4 h-4 mr-2" /> Back to API Keys
      </Button>

      {/* New rotated key alert */}
      {newKey && (
        <Card className="border-green-500 bg-green-50">
          <CardContent className="p-4">
            <p className="text-sm font-medium text-green-700 mb-2">
              ✓ New API Key Created — Copy it now (shown only once):
            </p>
            <Input readOnly value={newKey} className="font-mono text-xs bg-white" />
            <div className="flex gap-2 mt-3">
              <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(newKey)}>Copy</Button>
              <Button size="sm" variant="ghost" onClick={() => setNewKey(null)}>Dismiss</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold">{detail.name}</h1>
          <div className="flex gap-2 mt-2 flex-wrap">
            <Badge variant="outline" className="font-mono">{detail.keyPrefix}…</Badge>
            <Badge variant={detail.status === "active" ? "default" : detail.status === "rotating" ? "secondary" : "destructive"}>
              {detail.status}
            </Badge>
            <Badge variant="outline">{detail.tenant?.name || "—"}</Badge>
            <Badge variant="outline">{detail.tenant?.planTier || "—"}</Badge>
            <Badge
              variant="outline"
              className={
                healthStatus === "down" ? "border-red-500 text-red-700" :
                healthStatus === "degraded" ? "border-yellow-500 text-yellow-700" :
                "border-green-500 text-green-700"
              }
            >
              {healthStatus === "healthy" && <CheckCircle className="w-3 h-3 mr-1" />}
              {healthStatus === "degraded" && <AlertTriangle className="w-3 h-3 mr-1" />}
              {healthStatus === "down" && <AlertTriangle className="w-3 h-3 mr-1" />}
              Health: {healthStatus}
            </Badge>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {detail.status === "active" && (
            <>
              <Button size="sm" disabled={actionLoading} onClick={() => doAction("rotate", { gracePeriodHours: 24 })}>
                <RefreshCw className="w-4 h-4 mr-1" /> Rotate
              </Button>
              <Button size="sm" variant="destructive" disabled={actionLoading} onClick={handleRevoke}>
                <Ban className="w-4 h-4 mr-1" /> Revoke
              </Button>
            </>
          )}
          {detail.status === "active" && detail.expiresAt && (
            <Button size="sm" variant="outline" disabled={actionLoading}
              onClick={() => doAction("renew", { newExpiry: new Date(Date.now() + 365 * 86400000).toISOString() })}>
              <Clock className="w-4 h-4 mr-1" /> Renew (1 year)
            </Button>
          )}
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Zap className="w-3 h-3" /> Calls Today</div>
            <p className="text-xl font-bold">{(detail.callsToday || 0).toLocaleString("en-IN")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Activity className="w-3 h-3" /> Calls This Month</div>
            <p className="text-xl font-bold">{(detail.callsThisMonth || 0).toLocaleString("en-IN")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><IndianRupee className="w-3 h-3" /> Cost Today</div>
            <p className="text-xl font-bold">{formatINR(detail.costTodayPaise || 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><IndianRupee className="w-3 h-3" /> Cost This Month</div>
            <p className="text-xl font-bold">{formatINR(detail.costThisMonthPaise || 0)}</p>
          </CardContent>
        </Card>
      </div>

      {/* Rate limits + Spend cap */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Rate Limits & Spend Cap</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div>
              <div className="flex justify-between text-sm mb-1">
                <span className="text-muted-foreground">Quota Usage (Monthly Spend Cap)</span>
                <span>{(detail.quotaUsagePercent || 0).toFixed(1)}%</span>
              </div>
              <Progress
                value={Math.min(100, detail.quotaUsagePercent || 0)}
                className="h-2"
                indicatorClassName={
                  (detail.quotaUsagePercent || 0) > 80 ? "bg-red-500" :
                  (detail.quotaUsagePercent || 0) > 50 ? "bg-yellow-500" : "bg-green-500"
                }
              />
              <p className="text-xs text-muted-foreground mt-1">
                {formatINR(detail.costThisMonthPaise || 0)} of {formatINR(detail.monthlySpendCapPaise || 0)} used
              </p>
            </div>
            <Separator />
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Per Minute</p>
                <p className="font-medium">{detail.rateLimitPerMin || 0}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Per Hour</p>
                <p className="font-medium">{detail.rateLimitPerHour || 0}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Per Day</p>
                <p className="font-medium">{detail.rateLimitPerDay || 0}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Update Rate Limits</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Per Min</Label>
                <Input type="number" value={perMin} onChange={(e) => setPerMin(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Per Hour</Label>
                <Input type="number" value={perHour} onChange={(e) => setPerHour(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Per Day</Label>
                <Input type="number" value={perDay} onChange={(e) => setPerDay(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Monthly Cap (paise)</Label>
                <Input type="number" value={monthlyCap} onChange={(e) => setMonthlyCap(e.target.value)} />
              </div>
            </div>
            <Button size="sm" onClick={handleUpdateLimits}>Update Limits</Button>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-sm">Calls Per Day (last 30 days)</CardTitle></CardHeader>
          <CardContent>
            {chartData.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">No call data yet</p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="calls" stroke="#2563eb" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Cost Per Day (INR)</CardTitle></CardHeader>
          <CardContent>
            {chartData.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">No cost data yet</p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="costINR" fill="#9333ea" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">P95 + Avg Latency (last 24 snapshots)</CardTitle></CardHeader>
          <CardContent>
            {latencyData.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">No latency data yet</p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={latencyData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} unit="ms" />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="p95" stroke="#dc2626" strokeWidth={2} dot={false} name="P95 (ms)" />
                  <Line type="monotone" dataKey="avg" stroke="#16a34a" strokeWidth={2} dot={false} name="Avg (ms)" />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-sm">Error Rate % (last 24 snapshots)</CardTitle></CardHeader>
          <CardContent>
            {errorData.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">No error data yet</p>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={errorData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} unit="%" />
                  <Tooltip />
                  <Line type="monotone" dataKey="errorRate" stroke="#ea580c" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active Alerts for this key */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600" /> Active Alerts ({detail.alerts?.length || 0})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {(detail.alerts?.length || 0) === 0 ? (
            <p className="text-sm text-muted-foreground">No active alerts for this key.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {detail.alerts.map((a: any) => (
                <div key={a.id} className="flex items-start justify-between gap-2 text-sm bg-amber-50 p-3 rounded border border-amber-200">
                  <div>
                    <Badge variant={a.severity === "critical" ? "destructive" : "default"} className="mr-2">{a.severity}</Badge>
                    <span className="font-medium">{a.title}</span>
                    {a.body && <p className="text-xs text-muted-foreground mt-1">{a.body}</p>}
                  </div>
                  <span className="text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString("en-IN")}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Calls Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Recent Calls (last 100)</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left p-2 font-medium">Timestamp</th>
                  <th className="text-left p-2 font-medium">Endpoint</th>
                  <th className="text-left p-2 font-medium">Source</th>
                  <th className="text-right p-2 font-medium">Tokens</th>
                  <th className="text-right p-2 font-medium">Cost</th>
                  <th className="text-center p-2 font-medium">Status</th>
                  <th className="text-right p-2 font-medium">Duration</th>
                </tr>
              </thead>
              <tbody>
                {(detail.recentCalls || []).length === 0 && (
                  <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No calls logged yet</td></tr>
                )}
                {detail.recentCalls?.map((c: any) => (
                  <tr key={c.id} className="border-b hover:bg-muted/30">
                    <td className="p-2">{new Date(c.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "medium" })}</td>
                    <td className="p-2 font-mono">{c.endpoint}</td>
                    <td className="p-2">{c.source}</td>
                    <td className="p-2 text-right">{(c.totalTokens || 0).toLocaleString("en-IN")}</td>
                    <td className="p-2 text-right">{formatINR(c.costPaise || 0)}</td>
                    <td className="p-2 text-center">
                      <Badge variant={c.statusCode >= 400 ? "destructive" : "default"}>{c.statusCode}</Badge>
                    </td>
                    <td className="p-2 text-right">{(c.durationMs || 0).toLocaleString("en-IN")}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Health Snapshots */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <Gauge className="w-4 h-4" /> Health History (last 24 snapshots)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-60 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left p-2 font-medium">Snapshot Time</th>
                  <th className="text-left p-2 font-medium">Status</th>
                  <th className="text-right p-2 font-medium">Error Rate</th>
                  <th className="text-right p-2 font-medium">Avg Latency</th>
                  <th className="text-right p-2 font-medium">P95 Latency</th>
                  <th className="text-right p-2 font-medium">Calls</th>
                  <th className="text-right p-2 font-medium">Quota %</th>
                </tr>
              </thead>
              <tbody>
                {(detail.healthSnapshots || []).length === 0 && (
                  <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No health snapshots yet</td></tr>
                )}
                {detail.healthSnapshots?.map((h: any) => (
                  <tr key={h.id} className="border-b hover:bg-muted/30">
                    <td className="p-2">{new Date(h.snapshotAt).toLocaleString("en-IN")}</td>
                    <td className="p-2">
                      <Badge variant={h.status === "healthy" ? "default" : h.status === "degraded" ? "secondary" : "destructive"}>
                        {h.status}
                      </Badge>
                    </td>
                    <td className="p-2 text-right">{(h.errorRate || 0).toFixed(1)}%</td>
                    <td className="p-2 text-right">{(h.avgLatencyMs || 0).toLocaleString("en-IN")}ms</td>
                    <td className="p-2 text-right">{(h.p95LatencyMs || 0).toLocaleString("en-IN")}ms</td>
                    <td className="p-2 text-right">{(h.callsInWindow || 0).toLocaleString("en-IN")}</td>
                    <td className="p-2 text-right">{(h.quotaUsagePercent || 0).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Metadata */}
      <Card>
        <CardHeader><CardTitle className="text-sm">Key Metadata</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div><p className="text-xs text-muted-foreground">Created At</p><p>{new Date(detail.createdAt).toLocaleString("en-IN")}</p></div>
          <div><p className="text-xs text-muted-foreground">Last Call At</p><p>{detail.lastCallAt ? new Date(detail.lastCallAt).toLocaleString("en-IN") : "Never"}</p></div>
          <div><p className="text-xs text-muted-foreground">Last Error At</p><p>{detail.lastErrorAt ? new Date(detail.lastErrorAt).toLocaleString("en-IN") : "—"}</p></div>
          <div><p className="text-xs text-muted-foreground">Expires At</p><p>{detail.expiresAt ? new Date(detail.expiresAt).toLocaleString("en-IN") : "No expiry"}</p></div>
          <div><p className="text-xs text-muted-foreground">Rotated At</p><p>{detail.rotatedAt ? new Date(detail.rotatedAt).toLocaleString("en-IN") : "—"}</p></div>
          <div><p className="text-xs text-muted-foreground">Revoked At</p><p>{detail.revokedAt ? new Date(detail.revokedAt).toLocaleString("en-IN") : "—"}</p></div>
          <div className="col-span-2"><p className="text-xs text-muted-foreground">Last Error Message</p><p className="text-xs break-all">{detail.lastErrorMessage || "—"}</p></div>
        </CardContent>
      </Card>
    </div>
  )
}
