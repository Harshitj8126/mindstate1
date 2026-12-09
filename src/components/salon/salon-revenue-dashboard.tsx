"use client"

// ─────────────────────────────────────────────────────────────────────────────
// SalonRevenueDashboard — Tangible-style revenue metrics with week/month selector.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { IndianRupee, TrendingUp, Calendar, Users, Clock, ChevronLeft, ChevronRight, BarChart3, Award } from "lucide-react"

interface RevenueBucket {
  paymentMode: string
  count: number
  amount: number
}

interface RevenueDashboard {
  period: { kind: "week" | "month"; offset: number; start: string; end: string; label: string }
  grandTotal: number
  totalAppointments: number
  completedCount: number
  cancelledCount: number
  noShowCount: number
  averageTicket: number
  buckets: RevenueBucket[]
  topStylists: Array<{ stylistId: string; stylistName: string; revenue: number; count: number; color: string }>
  topServices: Array<{ serviceId: string; serviceName: string; category: string; revenue: number; count: number }>
  revenueByDay: Array<{ date: string; revenue: number; count: number }>
}

const BUCKET_COLORS: Record<string, string> = {
  CASH: "bg-emerald-100 text-emerald-700 border-emerald-200",
  UPI: "bg-purple-100 text-purple-700 border-purple-200",
  CARD: "bg-blue-100 text-blue-700 border-blue-200",
  PENDING: "bg-amber-100 text-amber-700 border-amber-200",
  FREE: "bg-gray-100 text-gray-600 border-gray-200",
}

export function SalonRevenueDashboard() {
  const [kind, setKind] = useState<"week" | "month">("week")
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState<RevenueDashboard | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    api.get<{ dashboard: RevenueDashboard }>(`/api/v1/salon/revenue?kind=${kind}&offset=${offset}`)
      .then((r) => setData(r.dashboard))
      .catch((e) => toast.error(e.message || "Failed to load revenue"))
      .finally(() => setLoading(false))
  }, [kind, offset])

  if (loading || !data) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[...Array(4)].map((_, i) => (
          <Card key={i}><CardContent className="p-4 h-24 animate-pulse bg-muted/40 rounded-xl" /></Card>
        ))}
      </div>
    )
  }

  const maxDailyRevenue = Math.max(...data.revenueByDay.map(d => d.revenue), 1)

  return (
    <div className="space-y-4">
      {/* Period selector */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border overflow-hidden">
            <button
              onClick={() => { setKind("week"); setOffset(0) }}
              className={cn("px-3 py-1.5 text-sm font-medium transition-colors", kind === "week" ? "bg-brand text-brand-foreground" : "bg-card hover:bg-accent")}
            >
              Week
            </button>
            <button
              onClick={() => { setKind("month"); setOffset(0) }}
              className={cn("px-3 py-1.5 text-sm font-medium transition-colors", kind === "month" ? "bg-brand text-brand-foreground" : "bg-card hover:bg-accent")}
            >
              Month
            </button>
          </div>
          <Button size="sm" variant="outline" onClick={() => setOffset(o => Math.min(0, o - 1))} disabled={offset <= -12}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setOffset(o => Math.min(0, o + 1))} disabled={offset >= 0}>
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
        <Badge variant="outline" className="bg-brand/5 text-brand border-brand/30">
          <Calendar className="w-3 h-3 mr-1" /> {data.period.label}
        </Badge>
      </div>

      {/* Top stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-emerald-200">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1">
              <IndianRupee className="w-4 h-4 text-emerald-600" />
              <Badge className="text-[10px] bg-emerald-100 text-emerald-700">Total Revenue</Badge>
            </div>
            <div className="text-2xl font-bold text-emerald-700">₹{Math.round(data.grandTotal).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-0.5">Excludes free services</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1">
              <Calendar className="w-4 h-4 text-brand" />
              <Badge variant="outline" className="text-[10px]">Appointments</Badge>
            </div>
            <div className="text-2xl font-bold">{data.totalAppointments}</div>
            <div className="text-xs text-muted-foreground mt-0.5">{data.completedCount} completed · {data.cancelledCount} cancelled</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1">
              <TrendingUp className="w-4 h-4 text-purple-600" />
              <Badge variant="outline" className="text-[10px]">Avg Ticket</Badge>
            </div>
            <div className="text-2xl font-bold text-purple-700">₹{Math.round(data.averageTicket).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-0.5">Per paid appointment</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-1">
              <Clock className="w-4 h-4 text-amber-600" />
              <Badge variant="outline" className="text-[10px]">No-show Rate</Badge>
            </div>
            <div className="text-2xl font-bold text-amber-700">
              {data.totalAppointments > 0 ? Math.round((data.noShowCount / data.totalAppointments) * 100) : 0}%
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">{data.noShowCount} no-shows</div>
          </CardContent>
        </Card>
      </div>

      {/* Payment buckets + daily revenue chart */}
      <div className="grid lg:grid-cols-2 gap-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <IndianRupee className="w-4 h-4" /> Revenue by Payment Mode
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.buckets.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-4">No revenue this period</div>
            ) : data.buckets.map((b) => (
              <div key={b.paymentMode} className="flex items-center justify-between p-2 rounded-lg border bg-muted/30">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={cn("text-[10px]", BUCKET_COLORS[b.paymentMode] || BUCKET_COLORS.PENDING)}>
                    {b.paymentMode}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{b.count} appts</span>
                </div>
                <div className="text-sm font-semibold">₹{Math.round(b.amount).toLocaleString("en-IN")}</div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <BarChart3 className="w-4 h-4" /> Daily Revenue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-end gap-1 h-32">
              {data.revenueByDay.map((d) => {
                const heightPct = (d.revenue / maxDailyRevenue) * 100
                return (
                  <div key={d.date} className="flex-1 flex flex-col items-center justify-end" title={`${d.date}: ₹${Math.round(d.revenue)} (${d.count} appts)`}>
                    <div className="text-[8px] text-muted-foreground mb-0.5">
                      {d.count > 0 ? `₹${Math.round(d.revenue / 1000)}k` : ""}
                    </div>
                    <div
                      className={cn("w-full rounded-t transition-all", d.count > 0 ? "bg-brand/70 hover:bg-brand" : "bg-muted")}
                      style={{ height: `${Math.max(2, heightPct)}%` }}
                    />
                    <div className="text-[8px] text-muted-foreground mt-1">
                      {new Date(d.date).toLocaleDateString("en-IN", { day: "2-digit" })}
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Top stylists + top services */}
      <div className="grid lg:grid-cols-2 gap-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-500" /> Top Stylists
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.topStylists.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-4">No data</div>
            ) : data.topStylists.slice(0, 5).map((s, idx) => (
              <div key={s.stylistId} className="flex items-center gap-3">
                <div className="text-xs font-bold text-muted-foreground w-4">{idx + 1}</div>
                <div className="w-3 h-3 rounded-full" style={{ backgroundColor: s.color }} />
                <div className="flex-1">
                  <div className="text-sm font-medium truncate">{s.stylistName}</div>
                  <div className="text-[10px] text-muted-foreground">{s.count} appointments</div>
                </div>
                <div className="text-sm font-semibold">₹{Math.round(s.revenue).toLocaleString("en-IN")}</div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Users className="w-4 h-4 text-brand" /> Top Services
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.topServices.length === 0 ? (
              <div className="text-sm text-muted-foreground text-center py-4">No data</div>
            ) : data.topServices.slice(0, 5).map((s, idx) => (
              <div key={s.serviceId} className="flex items-center gap-3">
                <div className="text-xs font-bold text-muted-foreground w-4">{idx + 1}</div>
                <div className="flex-1">
                  <div className="text-sm font-medium truncate">{s.serviceName}</div>
                  <div className="text-[10px] text-muted-foreground">{s.count} sold · {s.category}</div>
                </div>
                <div className="text-sm font-semibold">₹{Math.round(s.revenue).toLocaleString("en-IN")}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
