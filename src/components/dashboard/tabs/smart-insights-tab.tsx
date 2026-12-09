"use client"

import { useEffect, useState, useCallback } from "react"
import {
  Brain, Sparkles, TrendingUp, Users, Package, AlertTriangle, RefreshCw,
  Trophy, Lightbulb, FileText, Clock, IndianRupee, ShoppingBag, AlertCircle,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Types ──────────────────────────────────────────────────────────────────
interface InsightReport {
  id: string
  reportType: string
  content: string
  metrics: string | null
  highlights: string | null
  period: string
  createdAt: string
}

interface Metrics {
  orders_today?: number
  orders_yesterday?: number
  revenue_today?: number
  revenue_yesterday?: number
  revenue_delta_pct?: number
  new_customers_today?: number
  queries_today?: number
  broadcasts_sent_today?: number
  reminders_dispatched_today?: number
  at_risk_customers?: number
}

// ─── Main Tab ──────────────────────────────────────────────────────────────────
export function SmartInsightsTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [reports, setReports] = useState<InsightReport[]>([])
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    api.get<{ reports: InsightReport[] }>("/api/v1/insights?limit=30").then((d) => {
      setReports(d.reports || [])
      if (d.reports?.length > 0 && !selectedId) setSelectedId(d.reports[0].id)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [selectedId])

  useEffect(() => { load() }, [load])

  const handleGenerate = async () => {
    setGenerating(true)
    try {
      const res = await api.post<{ result: { reportId: string; period: string; content: string; metrics: Metrics; highlights: string[] } }>("/api/v1/insights", { reportType: "daily" })
      toast.success(`Daily insight generated for ${res.result.period}`)
      onRefresh()
      load()
      setSelectedId(res.result.reportId)
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setGenerating(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        <div className="grid lg:grid-cols-3 gap-4">
          <Skeleton className="h-64 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    )
  }

  const latest = reports[0]
  const selected = reports.find((r) => r.id === selectedId) || latest
  const metrics: Metrics = selected?.metrics ? safeParseJSON(selected.metrics) : {}
  const highlights: string[] = selected?.highlights ? safeParseJSON(selected.highlights) : []

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Smart Insights</div>
              <div className="text-sm text-muted-foreground">AI-generated daily business reports. Best sellers, customer trends, inventory alerts — all automated.</div>
            </div>
          </div>
          <Button onClick={handleGenerate} disabled={generating} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            <Sparkles className={cn("w-4 h-4 mr-2", generating && "animate-pulse")} />
            {generating ? "Generating…" : "Generate New Insight"}
          </Button>
        </CardContent>
      </Card>

      {/* Metric cards (only when a report is selected) */}
      {selected && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <StatCard
            label="Revenue Today"
            value={`₹${Math.round(metrics.revenue_today || 0).toLocaleString("en-IN")}`}
            icon={IndianRupee}
            accent
            trend={metrics.revenue_delta_pct !== undefined ? { value: metrics.revenue_delta_pct, label: "vs yest." } : undefined}
          />
          <StatCard label="Orders Today" value={metrics.orders_today || 0} icon={ShoppingBag} />
          <StatCard label="New Customers" value={metrics.new_customers_today || 0} icon={Users} />
          <StatCard label="At-Risk Customers" value={metrics.at_risk_customers || 0} icon={AlertTriangle} />
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Insight content */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="w-4 h-4" /> Latest Report
            </CardTitle>
            {selected && (
              <Badge variant="secondary" className="text-[10px]">
                <Clock className="w-3 h-3 mr-1" />
                {new Date(selected.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
              </Badge>
            )}
          </CardHeader>
          <CardContent>
            {selected ? (
              <div className="space-y-4">
                {/* Highlights chips */}
                {highlights.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {highlights.slice(0, 5).map((h, i) => (
                      <Badge key={i} variant="outline" className="text-[10px] max-w-full">
                        <Lightbulb className="w-3 h-3 mr-1 shrink-0 text-amber-600" />
                        <span className="truncate">{h}</span>
                      </Badge>
                    ))}
                  </div>
                )}
                {/* Full report content */}
                <div className="whitespace-pre-wrap text-sm leading-relaxed bg-secondary/30 rounded-lg p-4 max-h-[480px] overflow-y-auto scroll-thin">
                  {selected.content}
                </div>
                <div className="text-[10px] text-muted-foreground">Period: {selected.period}</div>
              </div>
            ) : (
              <div className="text-sm text-muted-foreground text-center py-12">
                <Brain className="w-8 h-8 mx-auto mb-2 opacity-50" />
                No insight reports yet. Click <span className="font-medium text-foreground">Generate New Insight</span> above to have the AI write a daily report.
              </div>
            )}
          </CardContent>
        </Card>

        {/* Past reports list */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="w-4 h-4" /> Past Reports ({reports.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="max-h-[540px] overflow-y-auto scroll-thin">
            {reports.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-6">
                No past insights. Generate your first one above.
              </div>
            ) : (
              <div className="space-y-1.5">
                {reports.map((r) => {
                  const isActive = selectedId === r.id
                  return (
                    <button
                      key={r.id}
                      onClick={() => setSelectedId(r.id)}
                      className={cn(
                        "w-full text-left p-3 rounded-lg border transition-colors",
                        isActive ? "border-brand bg-brand/5" : "border-transparent hover:bg-accent/50"
                      )}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <div className="text-sm font-medium truncate">{r.period}</div>
                        <Badge variant="secondary" className="text-[10px] uppercase">{r.reportType}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground line-clamp-2">{r.content.slice(0, 120)}…</div>
                      <div className="text-[10px] text-muted-foreground mt-1 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(r.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

// ─── Helper ──────────────────────────────────────────────────────────────────
function safeParseJSON<T>(s: string): T {
  try { return JSON.parse(s) as T } catch { return {} as T }
}
