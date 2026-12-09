"use client"

/**
 * Real Estate CRM — Dashboard sub-tab (sub-tab #1 of 13).
 *
 * Pulls the enterprise KPI summary from GET /api/v1/crm/reports/summary and
 * renders 9 KPI cards (leads / hot-leads / bookings / active-projects / booking
 * value / commission accrued / collection-rate / overdue / site-visits-this-week),
 * plus a secondary row of 4 quick-stat tiles that mirror the top-level cards
 * shown in the parent CrmTab header.
 */

import { useEffect, useState } from "react"
import {
  Users, Flame, FileCheck2, Building2, IndianRupee, TrendingUp,
  Wallet, AlertTriangle, CalendarCheck,
  Home as HomeIcon, Clock,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { StatCard } from "./stat-card"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { RefreshCw } from "lucide-react"
import { formatINR, formatINRCompact, LoadingBlock, SectionCard } from "./real-estate-shared"

interface DashboardSummary {
  leads: number
  hotLeads: number
  bookings: number
  activeProjects: number
  totalBookingValue: number
  totalCommissionAccrued: number
  collectionRate: number
  overdueAmount: number
  siteVisitsThisWeek: number
}

export function RealEstateDashboardTab() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const load = async () => {
    setRefreshing(true)
    try {
      const res = await api.get<{ summary: DashboardSummary }>("/api/v1/crm/reports/summary")
      setSummary(res.summary)
    } catch (err) {
      // soft-fail — leave previous summary in place
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { load() }, [])

  if (loading) return <LoadingBlock rows={3} />

  const s = summary || ({} as DashboardSummary)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium">Enterprise KPI overview</div>
          <div className="text-xs text-muted-foreground">Aggregated from leads, bookings, projects, commissions, and site visits</div>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={refreshing}>
          <RefreshCw className={`w-4 h-4 mr-1.5 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Refreshing…" : "Refresh"}
        </Button>
      </div>

      {/* Primary KPI grid — 9 cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        <StatCard label="Total Leads" value={s.leads ?? 0} icon={Users} accent />
        <StatCard label="Hot Leads" value={s.hotLeads ?? 0} icon={Flame} />
        <StatCard label="Total Bookings" value={s.bookings ?? 0} icon={FileCheck2} />
        <StatCard label="Active Projects" value={s.activeProjects ?? 0} icon={Building2} />
        <StatCard label="Booking Value" value={formatINRCompact(s.totalBookingValue ?? 0)} icon={IndianRupee} />
        <StatCard label="Commission Accrued" value={formatINRCompact(s.totalCommissionAccrued ?? 0)} icon={TrendingUp} />
        <StatCard label="Collection Rate" value={`${(s.collectionRate ?? 0).toFixed(1)}%`} icon={Wallet} />
        <StatCard label="Overdue Amount" value={formatINRCompact(s.overdueAmount ?? 0)} icon={AlertTriangle} />
        <StatCard label="Site Visits / Week" value={s.siteVisitsThisWeek ?? 0} icon={CalendarCheck} />
      </div>

      {/* Secondary row — 4 quick stat tiles mirroring the CrmTab header row */}
      <SectionCard title="Quick stats" icon={Clock}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <StatCard label="Total Leads" value={s.leads ?? 0} icon={Users} accent />
          <StatCard label="Active Projects" value={s.activeProjects ?? 0} icon={Building2} />
          <StatCard label="Total Bookings" value={s.bookings ?? 0} icon={FileCheck2} />
          <StatCard label="Site Visits / Week" value={s.siteVisitsThisWeek ?? 0} icon={CalendarCheck} />
        </div>
      </SectionCard>

      {/* Mini breakdowns */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground mb-1">Total Booking Value</div>
            <div className="text-2xl font-bold">{formatINR(s.totalBookingValue ?? 0)}</div>
            <div className="text-xs text-muted-foreground mt-1">Sum of agreement values across non-cancelled bookings</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground mb-1">Overdue Amount</div>
            <div className="text-2xl font-bold text-rose-600">{formatINR(s.overdueAmount ?? 0)}</div>
            <div className="text-xs text-muted-foreground mt-1">Sum of overdue schedule items (due date passed, unpaid)</div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
