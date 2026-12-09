"use client"

// CustomerIntelligenceCard — Prompt P07 dashboard widget.
//
// Shows up to 6 KPIs for the tenant's customer base:
//   - Total customers
//   - At-risk count (red alert if > 0)
//   - VIP count
//   - Average LTV (₹)
//   - Churn rate (at-risk + churned) / total, %
//   - A pie chart of customers by segment
//
// Also exposes two action buttons:
//   - "Recompute now"  → POST /api/v1/customers/intelligence
//   - "Run engine"     → POST /api/v1/segments/engine  (creates defaults +
//                        recomputes memberships + triggers action proposals)
//
// Used by the dashboard's overview tab.

import { useState } from "react"
import { Users, AlertTriangle, Crown, IndianRupee, RefreshCw, Cog, TrendingDown } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from "recharts"
import { toast } from "sonner"
import { api } from "@/lib/api-client"
import { useApiQuery, useInvalidateQuery } from "@/hooks/use-api-query"

interface SegmentStat {
  segmentKey: string
  name: string
  color: string
  isAuto: boolean
  memberCount: number
  totalLTV: number
  avgChurnRisk: number
  avgLTV: number
}

interface IntelligenceData {
  summary: {
    totalCustomers: number
    totalLTV: number
    avgLTV: number
    atRiskCount: number
    churnedCount: number
    vipCount: number
    bySegment: Record<string, number>
    churnRate: number
    avgChurnRisk: number
    topCustomers: Array<{ id: string; name: string | null; phone: string | null; lifetimeValue: number; segment: string }>
    recentSignups: Array<{ id: string; name: string | null; phone: string | null; segment: string; createdAt: string }>
  }
  segments: SegmentStat[]
  totals: {
    totalCustomers: number
    totalLTV: number
    avgLTV: number
    avgChurnRisk: number
    atRiskCount: number
    churnedCount: number
    vipCount: number
    churnRate: number
  }
}

const SEGMENT_COLORS: Record<string, string> = {
  vip: "#9333EA",          // purple-600
  high_value: "#CA8A04",   // yellow-600
  regular: "#16A34A",      // green-600
  new: "#0EA5E9",          // sky-500
  chronic: "#0891B2",      // cyan-600
  at_risk: "#F59E0B",      // amber-500
  churned: "#DC2626",      // red-600
  inactive: "#6B7280",     // gray-500
}

const SEGMENT_LABELS: Record<string, string> = {
  vip: "VIP",
  high_value: "High-Value",
  regular: "Regular",
  new: "New",
  chronic: "Chronic",
  at_risk: "At-Risk",
  churned: "Churned",
  inactive: "Inactive",
}

function formatINR(n: number): string {
  if (!isFinite(n) || n === 0) return "₹0"
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(2)} Cr`
  if (n >= 100000) return `₹${(n / 100000).toFixed(2)} L`
  if (n >= 1000) return `₹${(n / 1000).toFixed(1)}k`
  return `₹${Math.round(n)}`
}

export function CustomerIntelligenceCard() {
  const { data, isLoading: loading } = useApiQuery<IntelligenceData>("/api/v1/customers/intelligence")
  const invalidate = useInvalidateQuery()
  const [recomputing, setRecomputing] = useState(false)
  const [runningEngine, setRunningEngine] = useState(false)

  const load = async () => {
    invalidate("/api/v1/customers/intelligence")
  }

  const handleRecompute = async () => {
    setRecomputing(true)
    try {
      const res: any = await api.post("/api/v1/customers/intelligence", {})
      toast.success(`Recomputed ${res.processed} customers in ${(res.durationMs / 1000).toFixed(1)}s`)
      await load()
    } catch (e: any) {
      toast.error(e?.message || "Recompute failed")
    } finally {
      setRecomputing(false)
    }
  }

  const handleRunEngine = async () => {
    setRunningEngine(true)
    try {
      // 1. Create defaults (idempotent)
      await api.post("/api/v1/segments/engine", { action: "create_defaults" })
      // 2. Recompute memberships
      const recompute: any = await api.post("/api/v1/segments/engine", { action: "recompute" })
      // 3. Trigger segment-change actions
      const trigger: any = await api.post("/api/v1/segments/engine", { action: "trigger_actions" })
      const added = recompute?.result?.totalAdded ?? 0
      const removed = recompute?.result?.totalRemoved ?? 0
      const created = trigger?.result?.totalCreated ?? 0
      toast.success(
        `Engine ran: ${added} added, ${removed} removed, ${created} action proposals created`
      )
      await load()
    } catch (e: any) {
      toast.error(e?.message || "Engine run failed")
    } finally {
      setRunningEngine(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="w-4 h-4" /> Customer Intelligence
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-sm text-muted-foreground animate-pulse">Loading customer intelligence…</div>
        </CardContent>
      </Card>
    )
  }

  if (!data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="w-4 h-4" /> Customer Intelligence
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-sm text-muted-foreground">Customer intelligence unavailable.</div>
        </CardContent>
      </Card>
    )
  }

  const t = data.totals
  const pieData = (data.segments || [])
    .filter((s) => s.memberCount > 0)
    .map((s) => ({
      name: SEGMENT_LABELS[s.segmentKey] || s.name,
      value: s.memberCount,
      color: s.color || SEGMENT_COLORS[s.segmentKey] || "#9CA3AF",
    }))

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Users className="w-4 h-4" /> Customer Intelligence
        </CardTitle>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={handleRecompute}
            disabled={recomputing || runningEngine}
            className="h-7 text-xs"
          >
            <RefreshCw className={`w-3 h-3 mr-1 ${recomputing ? "animate-spin" : ""}`} />
            {recomputing ? "Recomputing…" : "Recompute"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleRunEngine}
            disabled={recomputing || runningEngine}
            className="h-7 text-xs"
          >
            <Cog className={`w-3 h-3 mr-1 ${runningEngine ? "animate-spin" : ""}`} />
            {runningEngine ? "Running…" : "Run engine"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* KPI row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <KpiTile label="Total" value={t.totalCustomers} icon={Users} />
          <KpiTile
            label="At-Risk"
            value={t.atRiskCount}
            icon={AlertTriangle}
            tone={t.atRiskCount > 0 ? "alert" : "neutral"}
          />
          <KpiTile label="VIP" value={t.vipCount} icon={Crown} tone="vip" />
          <KpiTile label="Avg LTV" value={formatINR(t.avgLTV)} icon={IndianRupee} />
          <KpiTile
            label="Churn Rate"
            value={`${t.churnRate.toFixed(1)}%`}
            icon={TrendingDown}
            tone={t.churnRate > 30 ? "alert" : "neutral"}
          />
        </div>

        {/* At-risk alert banner */}
        {t.atRiskCount > 0 && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div className="text-xs">
              <span className="font-medium text-amber-900 dark:text-amber-200">
                {t.atRiskCount} customer{t.atRiskCount === 1 ? "" : "s"} at risk of churning
                {t.churnedCount > 0 ? ` · ${t.churnedCount} already churned` : ""}.
              </span>
              <span className="text-amber-700 dark:text-amber-300 ml-1">
                Run the engine to generate win-back campaigns.
              </span>
            </div>
          </div>
        )}

        {/* Pie + segment legend */}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="h-[180px]">
            {pieData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={75}
                    paddingAngle={2}
                    dataKey="value"
                  >
                    {pieData.map((d, i) => (
                      <Cell key={i} fill={d.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: any, name: any) => [`${value} customers`, name]}
                    contentStyle={{ fontSize: 12, borderRadius: 8 }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 11 }}
                    iconSize={8}
                    layout="horizontal"
                    align="center"
                    verticalAlign="bottom"
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                No customers yet
              </div>
            )}
          </div>

          <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1 scroll-thin">
            {(data.segments || [])
              .slice()
              .sort((a, b) => b.memberCount - a.memberCount)
              .map((s) => (
                <div key={s.segmentKey} className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: s.color || SEGMENT_COLORS[s.segmentKey] }}
                    />
                    <span className="truncate">{SEGMENT_LABELS[s.segmentKey] || s.name}</span>
                    {s.isAuto && (
                      <Badge variant="secondary" className="text-[9px] px-1 py-0 h-3.5">
                        auto
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <span className="font-medium text-foreground">{s.memberCount}</span>
                    <span>·</span>
                    <span>{formatINR(s.totalLTV)}</span>
                  </div>
                </div>
              ))}
          </div>
        </div>

        {/* Total LTV + avg churn footer */}
        <div className="grid grid-cols-2 gap-3 pt-2 border-t">
          <div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Total LTV</div>
            <div className="text-lg font-bold">{formatINR(t.totalLTV)}</div>
            <Progress value={Math.min(100, t.avgChurnRisk)} className="h-1 mt-1" />
            <div className="text-[10px] text-muted-foreground mt-1">
              Avg churn risk {t.avgChurnRisk.toFixed(1)}/100
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Churned</div>
            <div className="text-lg font-bold text-red-600 dark:text-red-400">
              {t.churnedCount}
              <span className="text-xs font-normal text-muted-foreground ml-1">
                / {t.totalCustomers}
              </span>
            </div>
            <div className="text-[10px] text-muted-foreground mt-1">
              {t.totalCustomers > 0
                ? `${((t.churnedCount / t.totalCustomers) * 100).toFixed(1)}% of base lost`
                : "No customers"}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── KPI tile subcomponent ───────────────────────────────────────────────────
function KpiTile({
  label,
  value,
  icon: Icon,
  tone = "neutral",
}: {
  label: string
  value: string | number
  icon: React.ComponentType<{ className?: string }>
  tone?: "neutral" | "alert" | "vip"
}) {
  const toneClass =
    tone === "alert"
      ? "bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900"
      : tone === "vip"
        ? "bg-purple-50 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900"
        : "bg-secondary text-muted-foreground"
  return (
    <div className={`rounded-lg border p-3 ${toneClass}`}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-[10px] uppercase tracking-wider opacity-80">{label}</span>
        <Icon className="w-3.5 h-3.5 opacity-70" />
      </div>
      <div className="text-xl font-bold tracking-tight">{value}</div>
    </div>
  )
}
