"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Loader2, ArrowLeft, Ban, CheckCircle, UserCog, Key, Bell, Activity,
  IndianRupee, Zap, ChevronRight, RefreshCw, Plus, AlertTriangle,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"

export default function AdminTenantDetailPage() {
  const params = useParams()
  const router = useRouter()
  const id = params.id as string
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  const [tenant, setTenant] = useState<any>(null)
  const [apiKeys, setApiKeys] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const [activeTab, setActiveTab] = useState("overview")

  const loadTenant = () =>
    fetch(`/api/v1/admin/tenants/${id}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setTenant(d.tenant))

  const loadApiKeys = () =>
    fetch(`/api/v1/admin/tenants/${id}/api-keys`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => setApiKeys(d.summary))
      .catch(() => setApiKeys(null))

  useEffect(() => {
    setLoading(true)
    Promise.all([loadTenant(), loadApiKeys()])
      .catch(() => toast.error("Failed to load tenant"))
      .finally(() => setLoading(false))
  }, [id])

  const doAction = async (action: string, body?: any) => {
    setActionLoading(true)
    try {
      const res = await fetch(`/api/v1/admin/tenants/${id}/${action}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || `Failed to ${action}`); return }
      toast.success(`${action} completed`)
      loadTenant()
    } catch {
      toast.error(`Failed to ${action}`)
    } finally {
      setActionLoading(false)
    }
  }

  const handleKeyAction = async (keyId: string, action: string) => {
    const res = await fetch(`/api/v1/admin/api-keys/${keyId}/${action}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    })
    if (res.ok) {
      toast.success(`${action} completed`)
      loadApiKeys()
    } else toast.error(`Failed to ${action}`)
  }

  const handleKeyRevoke = async (keyId: string) => {
    if (!confirm("Revoke this key immediately?")) return
    const res = await fetch(`/api/v1/admin/api-keys/${keyId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Revoked via tenant detail page" }),
    })
    if (res.ok) { toast.success("Key revoked"); loadApiKeys() } else toast.error("Failed to revoke")
  }

  if (loading) {
    return <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>
  }
  if (!tenant) {
    return <div className="text-center text-muted-foreground p-12">Tenant not found</div>
  }

  const formatINR = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`

  return (
    <div className="space-y-6">
      <Button variant="ghost" onClick={() => router.push("/admin/tenants")}>
        <ArrowLeft className="w-4 h-4 mr-2" /> Back to Tenants
      </Button>

      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold">{tenant.name}</h1>
          <div className="flex gap-2 mt-2 flex-wrap">
            <Badge variant="outline">{tenant.businessType}</Badge>
            <Badge variant="outline">{tenant.planTier}</Badge>
            <Badge variant={tenant.status === "active" ? "default" : "secondary"}>{tenant.status}</Badge>
            {tenant.assetPromoTrusted && <Badge variant="outline" className="border-green-500 text-green-700">Trusted</Badge>}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          {tenant.status === "active" ? (
            <Button variant="destructive" size="sm" disabled={actionLoading}
              onClick={() => doAction("suspend", { reason: "Manual suspension via admin panel" })}>
              <Ban className="w-4 h-4 mr-1" /> Suspend
            </Button>
          ) : tenant.status === "suspended" ? (
            <Button size="sm" disabled={actionLoading}
              onClick={() => doAction("reactivate", { reason: "Manual reactivation via admin panel" })}>
              <CheckCircle className="w-4 h-4 mr-1" /> Reactivate
            </Button>
          ) : null}
          <Button variant="outline" size="sm" disabled={actionLoading}
            onClick={() => doAction("impersonate", { reason: "Debugging via admin panel", durationMinutes: 30, writeMode: false })}>
            <UserCog className="w-4 h-4 mr-1" /> Impersonate
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid grid-cols-2 md:grid-cols-5 gap-1">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="api-keys">API Keys</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
          <TabsTrigger value="ai-employees">AI Employees</TabsTrigger>
          <TabsTrigger value="audit">Audit Log</TabsTrigger>
        </TabsList>

        {/* Overview Tab */}
        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">Business Info</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-sm">
                <div className="flex justify-between"><span className="text-muted-foreground">City:</span> <span>{tenant.city || "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">State:</span> <span>{tenant.state || "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">GSTIN:</span> <span>{tenant.gstin || "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Legal Name:</span> <span>{tenant.legalName || "—"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Query Count (Month):</span> <span>{tenant.queryCountMonth || 0}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Asset Promo Trusted:</span> <span>{tenant.assetPromoTrusted ? "✓" : "✗"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Profile Complete:</span> <span>{tenant.profileComplete ? "✓" : "✗"}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Created At:</span> <span>{new Date(tenant.createdAt).toLocaleDateString("en-IN")}</span></div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Connected Channels ({tenant.channels?.length || 0})</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-sm">
                {tenant.channels?.map((c: any) => (
                  <div key={c.id} className="flex justify-between">
                    <span>{c.label || c.type}</span>
                    <Badge variant="outline">{c.status}</Badge>
                  </div>
                ))}
                {!tenant.channels?.length && <p className="text-muted-foreground">No channels connected</p>}
              </CardContent>
            </Card>
          </div>

          {/* Quick API Keys summary on overview */}
          {apiKeys && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center justify-between">
                  <span className="flex items-center gap-2"><Key className="w-4 h-4" /> ZAI API Key Usage Snapshot</span>
                  <Button size="sm" variant="ghost" onClick={() => setActiveTab("api-keys")}>View all <ChevronRight className="w-4 h-4" /></Button>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="bg-blue-50 p-3 rounded-lg">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><Zap className="w-3 h-3" /> Calls Today</div>
                    <p className="text-lg font-bold">{(apiKeys.aggregate?.callsToday || 0).toLocaleString("en-IN")}</p>
                  </div>
                  <div className="bg-green-50 p-3 rounded-lg">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><Activity className="w-3 h-3" /> Calls This Month</div>
                    <p className="text-lg font-bold">{(apiKeys.aggregate?.callsThisMonth || 0).toLocaleString("en-IN")}</p>
                  </div>
                  <div className="bg-purple-50 p-3 rounded-lg">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><IndianRupee className="w-3 h-3" /> Cost Today</div>
                    <p className="text-lg font-bold">{formatINR(apiKeys.aggregate?.costTodayPaise || 0)}</p>
                  </div>
                  <div className="bg-orange-50 p-3 rounded-lg">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><IndianRupee className="w-3 h-3" /> Cost This Month</div>
                    <p className="text-lg font-bold">{formatINR(apiKeys.aggregate?.costThisMonthPaise || 0)}</p>
                  </div>
                </div>
                <div className="flex gap-3 mt-3 text-xs text-muted-foreground">
                  <span>Total keys: <strong>{apiKeys.totalKeys || 0}</strong></span>
                  <span>•</span>
                  <span>Active: <strong className="text-green-600">{apiKeys.activeKeys || 0}</strong></span>
                  <span>•</span>
                  <span>Rotating: <strong className="text-yellow-600">{apiKeys.rotatingKeys || 0}</strong></span>
                  <span>•</span>
                  <span>Revoked: <strong className="text-red-600">{apiKeys.revokedKeys || 0}</strong></span>
                  <span>•</span>
                  <span>Active alerts: <strong className={apiKeys.activeAlerts?.length ? "text-red-600" : ""}>{apiKeys.activeAlerts?.length || 0}</strong></span>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* API Keys Tab */}
        <TabsContent value="api-keys" className="space-y-4">
          {apiKeys === null ? (
            <Card><CardContent className="p-8 text-center text-muted-foreground">No API key data available</CardContent></Card>
          ) : (
            <>
              {/* Aggregate usage cards */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><Zap className="w-3 h-3" /> Calls Today</div>
                    <p className="text-xl font-bold">{(apiKeys.aggregate?.callsToday || 0).toLocaleString("en-IN")}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><Activity className="w-3 h-3" /> Calls This Month</div>
                    <p className="text-xl font-bold">{(apiKeys.aggregate?.callsThisMonth || 0).toLocaleString("en-IN")}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><IndianRupee className="w-3 h-3" /> Cost Today</div>
                    <p className="text-xl font-bold">{formatINR(apiKeys.aggregate?.costTodayPaise || 0)}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-1 text-xs text-muted-foreground"><IndianRupee className="w-3 h-3" /> Cost This Month</div>
                    <p className="text-xl font-bold">{formatINR(apiKeys.aggregate?.costThisMonthPaise || 0)}</p>
                  </CardContent>
                </Card>
              </div>

              {/* Active alerts */}
              {apiKeys.activeAlerts?.length > 0 && (
                <Card className="border-amber-200 bg-amber-50">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600" /> Active Alerts for this tenant ({apiKeys.activeAlerts.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {apiKeys.activeAlerts.slice(0, 10).map((a: any) => (
                      <div key={a.id} className="flex items-start justify-between gap-2 text-sm bg-white p-2 rounded border">
                        <div>
                          <Badge variant={a.severity === "critical" ? "destructive" : "default"} className="mr-2">{a.severity}</Badge>
                          <span className="font-medium">{a.title}</span>
                          {a.body && <p className="text-xs text-muted-foreground mt-1">{a.body}</p>}
                        </div>
                        <span className="text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString("en-IN")}</span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              {/* Keys table */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm flex items-center justify-between">
                    <span>ZAI API Keys ({apiKeys.totalKeys || 0})</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => router.push(`/admin/api-keys?tenantId=${id}`)}
                    >
                      <Plus className="w-3 h-3 mr-1" /> Manage in API Keys
                    </Button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="max-h-[500px] overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 sticky top-0">
                        <tr>
                          <th className="text-left p-3 font-medium">Name</th>
                          <th className="text-left p-3 font-medium">Prefix</th>
                          <th className="text-left p-3 font-medium">Status</th>
                          <th className="text-right p-3 font-medium">Calls Today</th>
                          <th className="text-right p-3 font-medium">Calls Month</th>
                          <th className="text-right p-3 font-medium">Cost Today</th>
                          <th className="text-right p-3 font-medium">Cost Month</th>
                          <th className="text-left p-3 font-medium">Quota %</th>
                          <th className="text-right p-3 font-medium">Errors</th>
                          <th className="text-left p-3 font-medium">Health</th>
                          <th className="text-center p-3 font-medium">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(apiKeys.keys || []).length === 0 && (
                          <tr><td colSpan={11} className="p-6 text-center text-muted-foreground">No API keys for this tenant yet</td></tr>
                        )}
                        {apiKeys.keys?.map((k: any) => (
                          <tr key={k.id} className="border-b hover:bg-muted/30 cursor-pointer" onClick={() => router.push(`/admin/api-keys/${k.id}`)}>
                            <td className="p-3 font-medium">{k.name}</td>
                            <td className="p-3 font-mono text-xs">{k.keyPrefix}…</td>
                            <td className="p-3">
                              <Badge variant={k.status === "active" ? "default" : k.status === "rotating" ? "secondary" : "destructive"}>{k.status}</Badge>
                            </td>
                            <td className="p-3 text-right">{(k.callsToday || 0).toLocaleString("en-IN")}</td>
                            <td className="p-3 text-right">{(k.callsThisMonth || 0).toLocaleString("en-IN")}</td>
                            <td className="p-3 text-right">{formatINR(k.costTodayPaise || 0)}</td>
                            <td className="p-3 text-right">{formatINR(k.costThisMonthPaise || 0)}</td>
                            <td className="p-3">
                              <div className="flex items-center gap-2">
                                <Progress
                                  value={Math.min(100, k.quotaUsagePercent || 0)}
                                  className="w-14 h-2"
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
                            <td className="p-3">
                              <Badge variant="outline" className={
                                k.healthStatus === "healthy" ? "border-green-500 text-green-700" :
                                k.healthStatus === "degraded" ? "border-yellow-500 text-yellow-700" :
                                k.healthStatus === "unknown" ? "border-gray-400 text-gray-500" :
                                "border-red-500 text-red-700"
                              }>
                                {k.healthStatus || "unknown"}
                              </Badge>
                            </td>
                            <td className="p-3" onClick={(e) => e.stopPropagation()}>
                              <div className="flex gap-1 justify-center">
                                {k.status === "active" && (
                                  <>
                                    <Button size="sm" variant="outline" title="Rotate" onClick={() => handleKeyAction(k.id, "rotate")}>
                                      <RefreshCw className="w-3 h-3" />
                                    </Button>
                                    <Button size="sm" variant="destructive" title="Revoke" onClick={() => handleKeyRevoke(k.id)}>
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

              {/* Recent Calls + Breakdowns */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <CardHeader className="pb-3"><CardTitle className="text-sm">Recent Calls (last 50)</CardTitle></CardHeader>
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
                          </tr>
                        </thead>
                        <tbody>
                          {(apiKeys.recentCalls || []).length === 0 && (
                            <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">No recent calls</td></tr>
                          )}
                          {apiKeys.recentCalls?.map((c: any) => (
                            <tr key={c.id} className="border-b hover:bg-muted/30">
                              <td className="p-2">{new Date(c.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })}</td>
                              <td className="p-2 font-mono">{c.endpoint}</td>
                              <td className="p-2">{c.source}</td>
                              <td className="p-2 text-right">{(c.totalTokens || 0).toLocaleString("en-IN")}</td>
                              <td className="p-2 text-right">{formatINR(c.costPaise || 0)}</td>
                              <td className="p-2 text-center">
                                <Badge variant={c.statusCode >= 400 ? "destructive" : "default"}>{c.statusCode}</Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-3"><CardTitle className="text-sm">Usage by Endpoint (last 30 days)</CardTitle></CardHeader>
                  <CardContent className="p-0">
                    <div className="max-h-96 overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/50 sticky top-0">
                          <tr>
                            <th className="text-left p-2 font-medium">Endpoint</th>
                            <th className="text-right p-2 font-medium">Calls</th>
                            <th className="text-right p-2 font-medium">Tokens</th>
                            <th className="text-right p-2 font-medium">Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(apiKeys.byEndpoint || []).length === 0 && (
                            <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">No usage yet</td></tr>
                          )}
                          {apiKeys.byEndpoint?.map((e: any, i: number) => (
                            <tr key={i} className="border-b hover:bg-muted/30">
                              <td className="p-2 font-mono">{e.endpoint}</td>
                              <td className="p-2 text-right">{(e.calls || 0).toLocaleString("en-IN")}</td>
                              <td className="p-2 text-right">{(e.tokens || 0).toLocaleString("en-IN")}</td>
                              <td className="p-2 text-right">{formatINR(e.costPaise || 0)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-sm">Usage by Source (last 30 days)</CardTitle></CardHeader>
                <CardContent className="p-0">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50">
                      <tr>
                        <th className="text-left p-2 font-medium">Source</th>
                        <th className="text-right p-2 font-medium">Calls</th>
                        <th className="text-right p-2 font-medium">Tokens</th>
                        <th className="text-right p-2 font-medium">Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(apiKeys.bySource || []).length === 0 && (
                        <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">No usage yet</td></tr>
                      )}
                      {apiKeys.bySource?.map((s: any, i: number) => (
                        <tr key={i} className="border-b hover:bg-muted/30">
                          <td className="p-2 font-medium">{s.source}</td>
                          <td className="p-2 text-right">{(s.calls || 0).toLocaleString("en-IN")}</td>
                          <td className="p-2 text-right">{(s.tokens || 0).toLocaleString("en-IN")}</td>
                          <td className="p-2 text-right">{formatINR(s.costPaise || 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        {/* Team Tab */}
        <TabsContent value="team" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Team Members ({tenant.teamMembers?.length || 0})</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {tenant.teamMembers?.map((m: any) => (
                <div key={m.id} className="flex justify-between border-b pb-1">
                  <span>{m.email}</span>
                  <Badge variant="outline">{m.role}</Badge>
                </div>
              ))}
              {!tenant.teamMembers?.length && <div className="text-muted-foreground">No team members</div>}
            </CardContent>
          </Card>
        </TabsContent>

        {/* AI Employees Tab */}
        <TabsContent value="ai-employees" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">AI Employees ({tenant.aiEmployees?.length || 0})</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {tenant.aiEmployees?.map((e: any) => (
                <div key={e.id} className="flex justify-between border-b pb-1">
                  <span>{e.roleId}</span>
                  <Badge variant="outline">{e.isActive ? "Active" : "Inactive"}</Badge>
                </div>
              ))}
              {!tenant.aiEmployees?.length && <div className="text-muted-foreground">No AI employees configured</div>}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Audit Tab */}
        <TabsContent value="audit" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Recent Audit Logs ({tenant.recentAuditLogs?.length || 0})</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {tenant.recentAuditLogs?.map((l: any) => (
                <div key={l.id} className="border-b pb-1">
                  <div className="flex justify-between">
                    <span className="font-medium">{l.actionType}</span>
                    <span className="text-xs text-muted-foreground">{new Date(l.createdAt).toLocaleString("en-IN")}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{l.reason}</p>
                  {l.adminUser && <p className="text-xs text-muted-foreground">— {l.adminUser.name} ({l.adminUser.email})</p>}
                </div>
              ))}
              {!tenant.recentAuditLogs?.length && <div className="text-muted-foreground">No audit logs for this tenant</div>}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
