"use client"

/**
 * Real Estate CRM — Reports sub-tab (#12 of 13).
 *
 * Seven independent report cards. Each card has its own "Refresh" button
 * that fetches the underlying report endpoint. Reports are NOT loaded
 * automatically — the user pulls what they need.
 *
 *   1. Funnel Report          GET /api/v1/crm/reports/funnel
 *   2. Source ROI             GET /api/v1/crm/reports/source-roi
 *   3. Agent Performance      GET /api/v1/crm/reports/agent-performance
 *   4. Collection Ageing      GET /api/v1/crm/reports/collection-ageing
 *   5. Broker Commissions     GET /api/v1/crm/reports/broker-commissions
 *   6. Sales Velocity         GET /api/v1/crm/reports/sales-velocity
 *   7. Inventory Ageing       GET /api/v1/crm/reports/inventory-ageing
 */

import { useState } from "react"
import {
  BarChart3, TrendingUp, Users, AlertTriangle, Wallet, TrendingDown, Boxes,
  RefreshCw,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import {
  formatINR, formatINRCompact, LoadingBlock, EmptyState, Pill,
} from "./real-estate-shared"

export function RealEstateReportsTab() {
  return (
    <div className="space-y-4">
      <FunnelReportCard />
      <div className="grid lg:grid-cols-2 gap-4">
        <SourceRoiCard />
        <AgentPerformanceCard />
      </div>
      <CollectionAgeingCard />
      <BrokerCommissionsCard />
      <SalesVelocityCard />
      <InventoryAgeingCard />
    </div>
  )
}

// ─── Card shell with refresh ────────────────────────────────────────────────

function ReportCard({
  title, icon: Icon, onRefresh, refreshing, children, action, className,
}: {
  title: string
  icon: any
  onRefresh: () => void
  refreshing: boolean
  children: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <Card className={className}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base flex items-center gap-2"><Icon className="w-4 h-4" />{title}</CardTitle>
          <div className="flex items-center gap-2">
            {action}
            <Button size="sm" variant="outline" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={cn("w-3.5 h-3.5 mr-1.5", refreshing && "animate-spin")} />
              {refreshing ? "Loading…" : "Refresh"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0">{children}</CardContent>
    </Card>
  )
}

// ─── 1. Funnel ──────────────────────────────────────────────────────────────

const FUNNEL_STAGES = ["new", "contacted", "qualified", "site_visit", "negotiation", "booking", "closed_won", "closed_lost"]

function FunnelReportCard() {
  const [report, setReport] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<any>("/api/v1/crm/reports/funnel")
      setReport(res)
    } catch (err: any) {
      toast.error(err.message || "Failed to load funnel report")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  const max = report?.stages ? Math.max(...FUNNEL_STAGES.map((s) => report.stages[s] || 0), 1) : 1

  return (
    <ReportCard title="Funnel Report" icon={BarChart3} onRefresh={load} refreshing={loading}>
      {!fetched ? (
        <EmptyState icon={BarChart3} title="Click Refresh to load the funnel" desc="Pipeline stages with counts + conversion rate." />
      ) : loading ? (
        <LoadingBlock rows={4} />
      ) : report ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div><div className="text-xs text-muted-foreground">Total leads</div><div className="text-lg font-bold">{report.totalLeads ?? 0}</div></div>
            <div><div className="text-xs text-muted-foreground">Conversion rate</div><div className="text-lg font-bold text-brand">{(report.conversionRate ?? 0).toFixed(1)}%</div></div>
            <div><div className="text-xs text-muted-foreground">Avg days to close</div><div className="text-lg font-bold">{report.avgTimeToClose ?? "—"}</div></div>
          </div>
          <div className="space-y-1.5">
            {FUNNEL_STAGES.map((s) => {
              const count = report.stages?.[s] ?? 0
              const pct = (count / max) * 100
              return (
                <div key={s} className="flex items-center gap-3">
                  <div className="w-24 text-xs capitalize">{s.replace(/_/g, " ")}</div>
                  <div className="flex-1 min-w-0">
                    <div className={cn("h-6 rounded bg-gradient-to-r from-brand/40 to-brand flex items-center px-2", count === 0 && "opacity-30")} style={{ width: `${Math.max(pct, 5)}%` }}>
                      <span className="text-[10px] font-medium text-brand-foreground">{count}</span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </ReportCard>
  )
}

// ─── 2. Source ROI ─────────────────────────────────────────────────────────

function SourceRoiCard() {
  const [data, setData] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ sources: any[] }>("/api/v1/crm/reports/source-roi")
      setData(res.sources || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load source ROI")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  return (
    <ReportCard title="Source ROI" icon={TrendingUp} onRefresh={load} refreshing={loading}>
      {!fetched ? (
        <EmptyState icon={TrendingUp} title="Click Refresh" desc="Per-source leads / won / lost / value." />
      ) : loading ? (
        <LoadingBlock rows={3} />
      ) : data.length === 0 ? (
        <EmptyState icon={TrendingUp} title="No data" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead className="text-right">Leads</TableHead>
              <TableHead className="text-right">Won</TableHead>
              <TableHead className="text-right">Conv %</TableHead>
              <TableHead className="text-right">Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((d: any) => (
              <TableRow key={d.source}>
                <TableCell className="text-xs font-medium capitalize">{d.source || "unknown"}</TableCell>
                <TableCell className="text-right text-xs">{d.leads}</TableCell>
                <TableCell className="text-right text-xs">{d.won}</TableCell>
                <TableCell className="text-right text-xs">{(d.conversionRate ?? 0).toFixed(0)}%</TableCell>
                <TableCell className="text-right text-xs font-mono">{formatINRCompact(d.estimatedValue)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ReportCard>
  )
}

// ─── 3. Agent Performance ──────────────────────────────────────────────────

function AgentPerformanceCard() {
  const [data, setData] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ agents: any[] }>("/api/v1/crm/reports/agent-performance")
      setData(res.agents || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load agent performance")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  return (
    <ReportCard title="Agent Performance" icon={Users} onRefresh={load} refreshing={loading}>
      {!fetched ? (
        <EmptyState icon={Users} title="Click Refresh" desc="Per-agent leaderboard." />
      ) : loading ? (
        <LoadingBlock rows={3} />
      ) : data.length === 0 ? (
        <EmptyState icon={Users} title="No agent assignments yet" desc="Assign leads to agents (set assignedAgent on CrmLead) to see the leaderboard." />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>#</TableHead>
              <TableHead>Agent</TableHead>
              <TableHead className="text-right">Leads</TableHead>
              <TableHead className="text-right">Won</TableHead>
              <TableHead className="text-right">Conv %</TableHead>
              <TableHead className="text-right">Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((a: any, i) => (
              <TableRow key={a.agentId || i}>
                <TableCell className="text-xs">
                  {i === 0 ? <Pill className="bg-brand/15 text-brand">★ 1</Pill> : <span className="text-muted-foreground">{i + 1}</span>}
                </TableCell>
                <TableCell className="text-xs font-medium">{a.agentName || a.agentId || "—"}</TableCell>
                <TableCell className="text-right text-xs">{a.leadsAssigned}</TableCell>
                <TableCell className="text-right text-xs">{a.leadsWon}</TableCell>
                <TableCell className="text-right text-xs">{(a.conversionRate ?? 0).toFixed(0)}%</TableCell>
                <TableCell className="text-right text-xs font-mono">{formatINRCompact(a.totalBookingValue)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ReportCard>
  )
}

// ─── 4. Collection Ageing ──────────────────────────────────────────────────

function CollectionAgeingCard() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<any>("/api/v1/crm/reports/collection-ageing")
      setData(res)
    } catch (err: any) {
      toast.error(err.message || "Failed to load collection ageing")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  const buckets = data?.buckets ? [
    { label: "Current", value: data.buckets.current, color: "text-brand" },
    { label: "1-7 days", value: data.buckets["1-7"], color: "text-amber-700" },
    { label: "8-30 days", value: data.buckets["8-30"], color: "text-amber-700" },
    { label: "31-60 days", value: data.buckets["31-60"], color: "text-orange-700" },
    { label: "60+ days", value: data.buckets["60+"], color: "text-rose-700" },
  ] : []

  return (
    <ReportCard title="Collection Ageing" icon={AlertTriangle} onRefresh={load} refreshing={loading}>
      {!fetched ? (
        <EmptyState icon={AlertTriangle} title="Click Refresh" desc="Overdue payment schedule buckets." />
      ) : loading ? (
        <LoadingBlock rows={3} />
      ) : data ? (
        <div className="space-y-3">
          <div className="grid grid-cols-5 gap-2">
            {buckets.map((b) => (
              <div key={b.label} className="text-center p-2 rounded-lg bg-secondary/40">
                <div className="text-[10px] text-muted-foreground">{b.label}</div>
                <div className={cn("text-sm font-bold mt-0.5", b.color)}>{formatINRCompact(b.value)}</div>
              </div>
            ))}
          </div>
          <div className="text-xs text-muted-foreground">Total overdue: <span className="font-medium text-rose-600">{formatINR(data.totalOverdue)}</span></div>
          <div>
            <div className="text-xs font-medium mb-1">Top overdue bookings</div>
            {data.overdueBookings?.length ? (
              <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                {data.overdueBookings.map((b: any) => (
                  <div key={b.bookingId} className="flex items-center justify-between text-xs p-2 rounded bg-secondary/30">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium truncate">{b.customerName}</div>
                      <div className="text-[11px] text-muted-foreground">{b.daysOverdue}d overdue</div>
                    </div>
                    <div className="font-mono text-rose-600 shrink-0">{formatINRCompact(b.overdueAmount)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">No overdue bookings.</div>
            )}
          </div>
        </div>
      ) : null}
    </ReportCard>
  )
}

// ─── 5. Broker Commissions ──────────────────────────────────────────────────

function BrokerCommissionsCard() {
  const [data, setData] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ brokers: any[] }>("/api/v1/crm/reports/broker-commissions")
      setData(res.brokers || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load broker commissions")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  return (
    <ReportCard title="Broker Commissions" icon={Wallet} onRefresh={load} refreshing={loading}>
      {!fetched ? (
        <EmptyState icon={Wallet} title="Click Refresh" desc="Per-broker commission accrual + payout status." />
      ) : loading ? (
        <LoadingBlock rows={3} />
      ) : data.length === 0 ? (
        <EmptyState icon={Wallet} title="No commission data" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Broker</TableHead>
              <TableHead className="text-right">Deals</TableHead>
              <TableHead className="text-right">Commission</TableHead>
              <TableHead className="text-right">TDS</TableHead>
              <TableHead className="text-right">Net</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Pending</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((b: any) => (
              <TableRow key={b.brokerId}>
                <TableCell className="text-xs font-medium">{b.brokerName}</TableCell>
                <TableCell className="text-right text-xs">{b.dealsCount}</TableCell>
                <TableCell className="text-right text-xs font-mono">{formatINRCompact(b.totalCommission)}</TableCell>
                <TableCell className="text-right text-xs font-mono text-rose-600">-{formatINRCompact(b.totalTds)}</TableCell>
                <TableCell className="text-right text-xs font-mono font-medium">{formatINRCompact(b.totalNetPayable)}</TableCell>
                <TableCell className="text-right text-xs">{b.paidCount}</TableCell>
                <TableCell className="text-right text-xs font-mono text-amber-700">{formatINRCompact(b.pendingPayout)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ReportCard>
  )
}

// ─── 6. Sales Velocity ──────────────────────────────────────────────────────

function SalesVelocityCard() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<any>("/api/v1/crm/reports/sales-velocity?periodMonths=3")
      setData(res)
    } catch (err: any) {
      toast.error(err.message || "Failed to load sales velocity")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  return (
    <ReportCard title="Sales Velocity" icon={TrendingDown} onRefresh={load} refreshing={loading}
      action={<span className="text-[11px] text-muted-foreground">last 3 months</span>}>
      {!fetched ? (
        <EmptyState icon={TrendingDown} title="Click Refresh" desc="Bookings / week + avg days to close + by-project." />
      ) : loading ? (
        <LoadingBlock rows={3} />
      ) : data ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div><div className="text-xs text-muted-foreground">Bookings / week</div><div className="text-lg font-bold text-brand">{(data.bookingsPerWeek ?? 0).toFixed(1)}</div></div>
            <div><div className="text-xs text-muted-foreground">Avg days to close</div><div className="text-lg font-bold">{data.avgDaysToClose ?? "—"}</div></div>
            <div><div className="text-xs text-muted-foreground">Total value</div><div className="text-lg font-bold">{formatINRCompact(data.totalValue ?? 0)}</div></div>
          </div>
          <div>
            <div className="text-xs font-medium mb-1">By project</div>
            {data.byProject?.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Project</TableHead>
                    <TableHead className="text-right">Bookings</TableHead>
                    <TableHead className="text-right">Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.byProject.map((p: any) => (
                    <TableRow key={p.projectId}>
                      <TableCell className="text-xs">{p.projectName}</TableCell>
                      <TableCell className="text-right text-xs">{p.bookingsCount}</TableCell>
                      <TableCell className="text-right text-xs font-mono">{formatINRCompact(p.totalValue)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="text-xs text-muted-foreground">No bookings in the selected period.</div>
            )}
          </div>
        </div>
      ) : null}
    </ReportCard>
  )
}

// ─── 7. Inventory Ageing ────────────────────────────────────────────────────

function InventoryAgeingCard() {
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [fetched, setFetched] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<any>("/api/v1/crm/reports/inventory-ageing")
      setData(res)
    } catch (err: any) {
      toast.error(err.message || "Failed to load inventory ageing")
    } finally {
      setLoading(false)
      setFetched(true)
    }
  }

  return (
    <ReportCard title="Inventory Ageing" icon={Boxes} onRefresh={load} refreshing={loading}>
      {!fetched ? (
        <EmptyState icon={Boxes} title="Click Refresh" desc="Per-project unit status + unsold ageing." />
      ) : loading ? (
        <LoadingBlock rows={3} />
      ) : data?.byProject?.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Project</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Avail</TableHead>
              <TableHead className="text-right">Booked</TableHead>
              <TableHead className="text-right">Sold</TableHead>
              <TableHead className="text-right">Unsold 90d</TableHead>
              <TableHead className="text-right">Unsold 180d</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.byProject.map((p: any) => (
              <TableRow key={p.projectId}>
                <TableCell className="text-xs font-medium">{p.projectName}</TableCell>
                <TableCell className="text-right text-xs">{p.total}</TableCell>
                <TableCell className="text-right text-xs text-emerald-700">{p.available}</TableCell>
                <TableCell className="text-right text-xs text-amber-700">{p.booked}</TableCell>
                <TableCell className="text-right text-xs text-brand">{p.sold}</TableCell>
                <TableCell className="text-right text-xs">
                  {p.unsold90d > 0 ? <Badge variant="outline" className="text-[10px] bg-amber-50 text-amber-800">{p.unsold90d}</Badge> : <span className="text-muted-foreground">0</span>}
                </TableCell>
                <TableCell className="text-right text-xs">
                  {p.unsold180d > 0 ? <Badge variant="outline" className="text-[10px] bg-rose-50 text-rose-700">{p.unsold180d}</Badge> : <span className="text-muted-foreground">0</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <EmptyState icon={Boxes} title="No inventory data" />
      )}
    </ReportCard>
  )
}
