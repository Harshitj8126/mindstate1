"use client"

// src/components/dashboard/tabs/coach-roi-tab.tsx
//
// Phase 4 — Coaching ERP Moat + Scale
// ROI dashboard: 3 stat cards (Total Savings / Total AI Cost / Net ROI Multiple)
// + line chart (monthly trend) + bar chart (per-role savings) + top-5 AI
// actions table + Export CSV button.
//
// Uses recharts (already installed). API: GET /api/v1/coaching/roi

import { useEffect, useState, useMemo } from "react"
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
  BarChart, Bar, CartesianGrid, Legend,
} from "recharts"
import { TrendingUp, IndianRupee, Sparkles, Loader2, Download, Trophy } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api-client"
import { toast } from "sonner"

interface RoiData {
  metrics: {
    perRole: Array<{ roleId: string; action: string; count: number; rupeesSaved: number }>
    totalSavings: number
    totalAiCost: number
    roiMultiple: number
    fromDate: string | null
    toDate: string | null
  }
  monthlyTrend: Array<{ month: string; savings: number; cost: number; multiple: number }>
  topActions: Array<{ proposalId: string; roleId: string | null; title: string; valuePaise: number; costPaise: number; multiple: number }>
}

export function CoachRoiTab() {
  const [data, setData] = useState<RoiData | null>(null)
  const [loading, setLoading] = useState(true)
  const today = new Date()
  const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000)
  const [fromDate, setFromDate] = useState(ninetyDaysAgo.toISOString().slice(0, 10))
  const [toDate, setToDate] = useState(today.toISOString().slice(0, 10))

  const load = () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (fromDate) params.set("fromDate", new Date(fromDate).toISOString())
    if (toDate) params.set("toDate", new Date(toDate).toISOString())
    api.get<RoiData>(`/api/v1/coaching/roi?${params.toString()}`)
      .then((r) => setData(r))
      .catch((e) => { toast.error(e.message); setData(null) })
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [fromDate, toDate])

  const handleExportCsv = () => {
    if (!data) return
    const lines: string[] = []
    lines.push("Section,Key,Value")
    lines.push(`Summary,Total Savings (INR),${data.metrics.totalSavings}`)
    lines.push(`Summary,Total AI Cost (INR),${data.metrics.totalAiCost}`)
    lines.push(`Summary,ROI Multiple,${data.metrics.roiMultiple.toFixed(2)}x`)
    lines.push("")
    lines.push("Per-Role Metrics")
    lines.push("Role,Action,Count,Rupees Saved")
    for (const m of data.metrics.perRole) {
      lines.push(`${m.roleId},${m.action},${m.count},${m.rupeesSaved}`)
    }
    lines.push("")
    lines.push("Monthly Trend")
    lines.push("Month,Savings (INR),Cost (INR),Multiple")
    for (const t of data.monthlyTrend) {
      lines.push(`${t.month},${t.savings},${t.cost},${t.multiple.toFixed(2)}`)
    }
    lines.push("")
    lines.push("Top AI Actions by ROI")
    lines.push("Proposal ID,Role,Title,Value (INR),Cost (INR),Multiple")
    for (const a of data.topActions) {
      lines.push(`${a.proposalId},${a.roleId || ""},"${a.title.replace(/"/g, '""')}",${a.valuePaise / 100},${a.costPaise / 100},${a.multiple.toFixed(2)}`)
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `coaching-roi-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
    toast.success("Exported CSV")
  }

  if (loading && !data) {
    return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
  }
  if (!data) {
    return <Card><CardContent className="text-center text-muted-foreground p-8">No ROI data available.</CardContent></Card>
  }

  const { metrics, monthlyTrend, topActions } = data

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <div>
            <Label className="text-xs">From</Label>
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-40" />
          </div>
          <div>
            <Label className="text-xs">To</Label>
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-40" />
          </div>
        </div>
        <Button variant="outline" onClick={handleExportCsv}><Download className="w-4 h-4 mr-2" /> Export CSV</Button>
      </div>

      {/* 3 stat cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 text-center">
            <Badge className="bg-emerald-100 text-emerald-700 mb-2"><IndianRupee className="w-3 h-3 mr-1" /> Total Savings</Badge>
            <p className="text-3xl font-bold">₹{metrics.totalSavings.toLocaleString("en-IN")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <Badge className="bg-orange-100 text-orange-700 mb-2"><IndianRupee className="w-3 h-3 mr-1" /> Total AI Cost</Badge>
            <p className="text-3xl font-bold">₹{metrics.totalAiCost.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 text-center">
            <Badge className="bg-purple-100 text-purple-700 mb-2"><TrendingUp className="w-3 h-3 mr-1" /> Net ROI Multiple</Badge>
            <p className="text-3xl font-bold">{metrics.roiMultiple > 0 ? metrics.roiMultiple.toFixed(2) : "0.00"}<span className="text-lg">x</span></p>
          </CardContent>
        </Card>
      </div>

      {/* Monthly trend line chart */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><TrendingUp className="w-4 h-4" /> Monthly Trend (Savings vs Cost)</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="savings" stroke="#10b981" name="Savings (INR)" />
                <Line type="monotone" dataKey="cost" stroke="#f59e0b" name="Cost (INR)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Per-role bar chart */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Sparkles className="w-4 h-4" /> Per-Role AI Savings</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.perRole}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="roleId" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="rupeesSaved" fill="#145A32" name="Savings (INR)" />
                <Bar dataKey="count" fill="#F59E0B" name="Action Count" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Top-5 AI actions by ROI */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Trophy className="w-4 h-4" /> Top-5 AI Actions by ROI</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {topActions.length === 0 ? (
            <p className="text-center text-muted-foreground p-4">No AI actions with both cost + value recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="text-left p-3">Role</th>
                    <th className="text-left p-3">Action</th>
                    <th className="text-right p-3">Value (₹)</th>
                    <th className="text-right p-3">Cost (₹)</th>
                    <th className="text-right p-3">Multiple</th>
                  </tr>
                </thead>
                <tbody>
                  {topActions.map((a, i) => (
                    <tr key={a.proposalId} className="border-t">
                      <td className="p-3"><Badge variant="secondary">{a.roleId || "—"}</Badge></td>
                      <td className="p-3 line-clamp-1">{a.title}</td>
                      <td className="text-right p-3">₹{(a.valuePaise / 100).toLocaleString("en-IN")}</td>
                      <td className="text-right p-3">₹{(a.costPaise / 100).toLocaleString("en-IN")}</td>
                      <td className="text-right p-3 font-semibold">{a.multiple.toFixed(2)}x</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
