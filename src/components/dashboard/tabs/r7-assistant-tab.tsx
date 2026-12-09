"use client"

// src/components/dashboard/tabs/r7-assistant-tab.tsx
//
// R7 Personal Assistant — Phase 6: Dashboard Tab.
//
// The R7 Assistant tab in the dashboard. Shows for all verticals (R7 works
// for all 12 verticals). Has 7 internal sub-tabs:
//   1. Overview — 6 summary cards
//   2. Briefing History — paginated list of past briefings
//   3. Action Log — paginated list of R7 actions
//   4. Learning — preferences + approval rates + active hours
//   5. Compliance — compliance tracker table
//   6. Competitor Prices — price snapshots table
//   7. ROI — monthly ROI dashboard
//
// Phase 6 Do Not #3: "Do NOT break the existing dashboard tab structure. The
// R7 tab is a new tab (like KiranaTab, SalonTab, etc.). It doesn't replace
// any existing tab."
// Phase 6 Do Not #4: "Do NOT forget to handle the edge case where R7 is not
// active. If AiEmployeeRoleConfig { roleId: 'R7', isActive: false }, the R7
// tab shows: 'R7 Personal Assistant is not active. Subscribe to R7 (₹1,999/mo)
// to get your AI Chief of Staff.' with a subscribe button."

import { useEffect, useState } from "react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Sparkles, Bell, TrendingUp, Clock, AlertCircle, CheckCircle2, XCircle, RefreshCw, DollarSign } from "lucide-react"
import { R7ChatPanel } from "../r7-chat-panel"
import { cn } from "@/lib/utils"

type SubTab = "overview" | "briefing-history" | "action-log" | "learning" | "compliance" | "competitor-prices" | "roi"

// ─── Main component ──────────────────────────────────────────────────────

export function R7AssistantTab() {
  const [activeTab, setActiveTab] = useState<SubTab>("overview")
  const [loading, setLoading] = useState(false)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-violet-600" />
            R7 Personal Assistant
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Your AI Chief of Staff — briefings, alerts, compliance, competitor prices, ROI.
          </p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as SubTab)} className="w-full">
        <TabsList className="grid grid-cols-4 sm:grid-cols-7 gap-1 h-auto">
          <TabsTrigger value="overview" className="text-xs">Overview</TabsTrigger>
          <TabsTrigger value="briefing-history" className="text-xs">Briefings</TabsTrigger>
          <TabsTrigger value="action-log" className="text-xs">Actions</TabsTrigger>
          <TabsTrigger value="learning" className="text-xs">Learning</TabsTrigger>
          <TabsTrigger value="compliance" className="text-xs">Compliance</TabsTrigger>
          <TabsTrigger value="competitor-prices" className="text-xs">Competitor</TabsTrigger>
          <TabsTrigger value="roi" className="text-xs">ROI</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <OverviewSubTab />
        </TabsContent>
        <TabsContent value="briefing-history" className="mt-4">
          <BriefingHistorySubTab />
        </TabsContent>
        <TabsContent value="action-log" className="mt-4">
          <ActionLogSubTab />
        </TabsContent>
        <TabsContent value="learning" className="mt-4">
          <LearningSubTab />
        </TabsContent>
        <TabsContent value="compliance" className="mt-4">
          <ComplianceSubTab />
        </TabsContent>
        <TabsContent value="competitor-prices" className="mt-4">
          <CompetitorPricesSubTab />
        </TabsContent>
        <TabsContent value="roi" className="mt-4">
          <ROISubTab />
        </TabsContent>
      </Tabs>

      {/* Chat panel — always visible at the bottom */}
      <div className="mt-6 border-t pt-4">
        <h3 className="text-sm font-semibold mb-2 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-600" />
          Chat with R7
        </h3>
        <R7ChatPanel />
      </div>
    </div>
  )
}

// ─── Sub-tab: Overview ────────────────────────────────────────────────────

function OverviewSubTab() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchOverview() {
      setLoading(true)
      try {
        const res = await fetch("/api/v1/r7/dashboard/overview")
        if (res.ok) {
          const json = await res.json()
          setData(json)
        }
      } catch {}
      setLoading(false)
    }
    fetchOverview()
  }, [])

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  if (data && data.r7Active === false) {
    return (
      <Card>
        <CardContent className="pt-6 text-center space-y-3">
          <Sparkles className="w-12 h-12 mx-auto text-muted-foreground" />
          <div>
            <p className="text-base font-medium">R7 Personal Assistant is not active</p>
            <p className="text-sm text-muted-foreground mt-1">
              Subscribe to R7 (₹1,999/mo) to get your AI Chief of Staff.
            </p>
          </div>
          <Button>Subscribe to R7</Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      <StatCard label="Briefings (month)" value={data?.briefingsSent ?? 0} tone="amber" icon={<Bell className="w-4 h-4" />} />
      <StatCard label="Actions (month)" value={data?.actionsTaken ?? 0} tone="emerald" icon={<CheckCircle2 className="w-4 h-4" />} />
      <StatCard label="ROI (month)" value={`₹${(data?.roi ?? 0).toLocaleString("en-IN")}`} tone="emerald" icon={<DollarSign className="w-4 h-4" />} />
      <StatCard label="Pending Alerts" value={data?.pendingAlerts ?? 0} tone="red" icon={<AlertCircle className="w-4 h-4" />} />
      <StatCard label="Compliance Due" value={data?.complianceDue ?? 0} tone="amber" icon={<Clock className="w-4 h-4" />} />
      <StatCard label="Active Hours" value={data?.peakActivity ?? "morning"} tone="muted" icon={<TrendingUp className="w-4 h-4" />} />
    </div>
  )
}

// ─── Sub-tab: Briefing History ───────────────────────────────────────────

function BriefingHistorySubTab() {
  const [items, setItems] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(0)
  const pageSize = 10

  useEffect(() => {
    async function fetchBriefings() {
      setLoading(true)
      try {
        const res = await fetch(`/api/v1/r7/dashboard/briefing-history?limit=${pageSize}&offset=${page * pageSize}`)
        if (res.ok) {
          const json = await res.json()
          setItems(json.items || [])
          setTotal(json.total || 0)
        }
      } catch {}
      setLoading(false)
    }
    fetchBriefings()
  }, [page])

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  if (items.length === 0) {
    return <div className="text-sm text-muted-foreground py-8 text-center">No briefings yet. R7 sends a daily briefing at 9 AM IST.</div>
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Briefing History</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {items.map((b) => (
          <div key={b.id} className="border rounded-lg p-3 text-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="font-medium">{new Date(b.briefingDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{b.language}</span>
                {b.acknowledgedAt ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <XCircle className="w-4 h-4 text-muted-foreground" />
                )}
                <span className="text-xs text-muted-foreground">{b.actionCount} actions</span>
              </div>
            </div>
            <div className="text-xs text-muted-foreground whitespace-pre-wrap line-clamp-3">{b.briefingText}</div>
          </div>
        ))}
        <div className="flex items-center justify-between pt-2">
          <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">{page * pageSize + 1}-{Math.min((page + 1) * pageSize, total)} of {total}</span>
          <Button variant="ghost" size="sm" disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Sub-tab: Action Log ─────────────────────────────────────────────────

function ActionLogSubTab() {
  const [items, setItems] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(0)
  const pageSize = 15

  useEffect(() => {
    async function fetchLogs() {
      setLoading(true)
      try {
        const res = await fetch(`/api/v1/r7/dashboard/action-log?limit=${pageSize}&offset=${page * pageSize}`)
        if (res.ok) {
          const json = await res.json()
          setItems(json.items || [])
          setTotal(json.total || 0)
        }
      } catch {}
      setLoading(false)
    }
    fetchLogs()
  }, [page])

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  if (items.length === 0) {
    return <div className="text-sm text-muted-foreground py-8 text-center">No actions yet.</div>
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Action Log</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {items.map((log) => (
          <div key={log.id} className="border rounded-lg p-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono font-medium">{log.actionType}</span>
              <span className="text-muted-foreground">{new Date(log.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
            </div>
            {log.result && <div className="text-muted-foreground mt-1">{log.result}</div>}
          </div>
        ))}
        <div className="flex items-center justify-between pt-2">
          <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">{page * pageSize + 1}-{Math.min((page + 1) * pageSize, total)} of {total}</span>
          <Button variant="ghost" size="sm" disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Sub-tab: Learning ──────────────────────────────────────────────────

function LearningSubTab() {
  const [prefs, setPrefs] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchPrefs() {
      setLoading(true)
      try {
        const res = await fetch("/api/v1/r7/dashboard/learning")
        if (res.ok) setPrefs(await res.json())
      } catch {}
      setLoading(false)
    }
    fetchPrefs()
  }, [])

  async function resetLearning() {
    if (!confirm("Reset all learning? R7 will start learning from scratch.")) return
    try {
      await fetch("/api/v1/r7/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetLearning: true }),
      })
      fetchPrefs()
    } catch {}
  }

  async function toggleVoice() {
    try {
      await fetch("/api/v1/r7/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceResponseEnabled: !prefs?.voiceResponseEnabled }),
      })
      fetchPrefs()
    } catch {}
  }

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Learning</CardTitle>
          <CardDescription>What R7 has learned from your behavior</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div><span className="text-muted-foreground">Preferred language:</span> {prefs?.preferredLanguage || "auto"}</div>
          <div><span className="text-muted-foreground">Preferred briefing hour:</span> {prefs?.preferredBriefingHour ?? 9}:00 IST</div>
          <div><span className="text-muted-foreground">Ignored items:</span> {(prefs?.ignoredItems || []).join(", ") || "none"}</div>
          <div><span className="text-muted-foreground">Preferred items:</span> {(prefs?.preferredItems || []).join(", ") || "none"}</div>
          <div>
            <span className="text-muted-foreground">Approval rates:</span>
            <div className="mt-1 space-y-1">
              {Object.entries(prefs?.approvalRates || {}).map(([action, rate]: [string, any]) => (
                <div key={action} className="flex items-center gap-2">
                  <span className="font-mono text-xs w-32">{action}</span>
                  <div className="flex-1 h-2 bg-muted rounded">
                    <div className="h-2 bg-violet-600 rounded" style={{ width: `${(rate * 100).toFixed(0)}%` }} />
                  </div>
                  <span className="text-xs">{(rate * 100).toFixed(0)}%</span>
                </div>
              ))}
              {Object.keys(prefs?.approvalRates || {}).length === 0 && <span className="text-xs text-muted-foreground">No data yet</span>}
            </div>
          </div>
          <div className="flex gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={toggleVoice}>
              {prefs?.voiceResponseEnabled ? "Disable" : "Enable"} Voice Responses
            </Button>
            <Button variant="outline" size="sm" onClick={resetLearning}>Reset Learning</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Sub-tab: Compliance ──────────────────────────────────────────────────

function ComplianceSubTab() {
  const [items, setItems] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchItems() {
      setLoading(true)
      try {
        const res = await fetch("/api/v1/r7/compliance")
        if (res.ok) {
          const json = await res.json()
          setItems(json.items || [])
        }
      } catch {}
      setLoading(false)
    }
    fetchItems()
  }, [])

  async function fileItem(id: string) {
    try {
      await fetch(`/api/v1/r7/compliance/${id}/file`, { method: "POST" })
      fetchItems()
    } catch {}
  }

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Compliance Tracker</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0 ? (
          <div className="text-sm text-muted-foreground text-center py-4">No compliance items. R7 seeds these automatically.</div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="border rounded-lg p-3 text-sm flex items-center justify-between">
              <div>
                <div className="font-medium">{item.complianceType.replace(/_/g, " ")}</div>
                <div className="text-xs text-muted-foreground">Due: {new Date(item.dueDate).toLocaleDateString("en-IN")}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={cn(
                  "text-xs px-2 py-0.5 rounded-full",
                  item.status === "filed" && "bg-emerald-100 text-emerald-700",
                  item.status === "pending" && "bg-amber-100 text-amber-700",
                  item.status === "overdue" && "bg-red-100 text-red-700",
                )}>{item.status}</span>
                {item.status === "pending" && (
                  <Button size="sm" variant="outline" onClick={() => fileItem(item.id)}>File</Button>
                )}
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  )
}

// ─── Sub-tab: Competitor Prices ─────────────────────────────────────────

function CompetitorPricesSubTab() {
  const [items, setItems] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [scanning, setScanning] = useState(false)

  useEffect(() => {
    async function fetchItems() {
      setLoading(true)
      try {
        const res = await fetch("/api/v1/r7/competitor-prices?limit=20")
        if (res.ok) {
          const json = await res.json()
          setItems(json.items || [])
        }
      } catch {}
      setLoading(false)
    }
    fetchItems()
  }, [])

  async function scanNow() {
    setScanning(true)
    try {
      await fetch("/api/v1/r7/competitor-prices/scan", { method: "POST" })
      fetchItems()
    } catch {}
    setScanning(false)
  }

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">Competitor Prices</CardTitle>
          <Button size="sm" variant="outline" onClick={scanNow} disabled={scanning}>
            <RefreshCw className={cn("w-4 h-4 mr-1", scanning && "animate-spin")} />
            {scanning ? "Scanning..." : "Scan Now"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0 ? (
          <div className="text-sm text-muted-foreground text-center py-4">No competitor price data yet. Click "Scan Now" to start.</div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="border rounded-lg p-3 text-sm flex items-center justify-between">
              <div>
                <div className="font-medium">{item.productName}</div>
                <div className="text-xs text-muted-foreground">
                  Owner: ₹{item.ownerPrice.toLocaleString("en-IN")} · Competitor: ₹{item.competitorPrice.toLocaleString("en-IN")}
                </div>
              </div>
              <div className={cn(
                "text-xs px-2 py-0.5 rounded-full font-medium",
                item.priceDiff < 0 ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700",
              )}>
                {item.priceDiff < 0 ? "Cheaper" : "Pricier"} by ₹{Math.abs(item.priceDiff).toLocaleString("en-IN")}
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  )
}

// ─── Sub-tab: ROI ────────────────────────────────────────────────────────

function ROISubTab() {
  const [roi, setRoi] = useState<any>(null)
  const [trend, setTrend] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function fetchROI() {
      setLoading(true)
      try {
        const [roiRes, trendRes] = await Promise.all([
          fetch("/api/v1/r7/roi"),
          fetch("/api/v1/r7/roi?months=6"),
        ])
        if (roiRes.ok) setRoi(await roiRes.json())
        if (trendRes.ok) {
          const json = await trendRes.json()
          setTrend(json.trend || [])
        }
      } catch {}
      setLoading(false)
    }
    fetchROI()
  }, [])

  if (loading) return <div className="text-sm text-muted-foreground">Loading...</div>

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">ROI this month</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {roi && (
            <>
              <div className="text-2xl font-bold text-emerald-600">
                ₹{Math.round(roi.netROI || 0).toLocaleString("en-IN")}
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-muted-foreground">Time saved</div>
                  <div className="font-medium">{(roi.timeSavedHours || 0).toFixed(1)} hours (₹{Math.round(roi.timeSavedRupees || 0).toLocaleString("en-IN")})</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Revenue generated</div>
                  <div className="font-medium">₹{Math.round(roi.revenueGenerated || 0).toLocaleString("en-IN")}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Cost prevented</div>
                  <div className="font-medium">₹{Math.round(roi.costPrevented || 0).toLocaleString("en-IN")}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">AI cost</div>
                  <div className="font-medium">₹{Math.round(roi.aiCost || 0).toLocaleString("en-IN")}</div>
                </div>
              </div>
              <div className="text-xs text-muted-foreground pt-2">
                {roi.actionCount || 0} actions this month
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">ROI Trend (6 months)</CardTitle></CardHeader>
        <CardContent>
          <div className="flex items-end gap-2 h-32">
            {trend.map((m) => {
              const maxRoi = Math.max(...trend.map((t) => Math.abs(t.netROI || 0)), 1)
              const height = Math.abs(m.netROI || 0) / maxRoi * 100
              return (
                <div key={m.month} className="flex-1 flex flex-col items-center gap-1">
                  <div
                    className={cn("w-full rounded-t", m.netROI >= 0 ? "bg-emerald-500" : "bg-red-500")}
                    style={{ height: `${Math.max(height, 2)}%` }}
                  />
                  <span className="text-xs text-muted-foreground">{m.month.split("-")[1]}</span>
                </div>
              )
            })}
            {trend.length === 0 && <div className="text-sm text-muted-foreground">No data yet</div>}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Helper: StatCard ───────────────────────────────────────────────────

function StatCard({ label, value, tone, icon }: {
  label: string
  value: string | number
  tone: "amber" | "emerald" | "red" | "muted"
  icon: React.ReactNode
}) {
  const toneClasses: Record<typeof tone, string> = {
    amber: "border-amber-200 bg-amber-50/40 dark:bg-amber-950/20",
    emerald: "border-emerald-200 bg-emerald-50/40 dark:bg-emerald-950/20",
    red: "border-red-200 bg-red-50/40 dark:bg-red-950/20",
    muted: "border-border bg-muted/20",
  }
  return (
    <div className={cn("rounded-lg border p-3", toneClasses[tone])}>
      <div className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-muted-foreground">
        {icon}
        {label}
      </div>
      <div className="text-xl font-semibold mt-0.5">{value}</div>
    </div>
  )
}
