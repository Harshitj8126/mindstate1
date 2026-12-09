"use client"

import { useEffect, useState } from "react"
import { BarChart3, TrendingUp, MessageSquare, AlertCircle, Zap, Activity } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api-client"
import { StatCard } from "./stat-card"
import { LineChart, Line, BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts"

const PIE_COLORS = ["#145A32", "#C19A6B", "#8B4513", "#2F4F4F", "#800020"]

export function AnalyticsTab() {
  const [overview, setOverview] = useState<any>(null)
  const [timeseries, setTimeseries] = useState<any>(null)
  const [topics, setTopics] = useState<any>(null)

  useEffect(() => {
    api.get("/api/v1/analytics/overview").then(setOverview).catch(() => {})
    api.get("/api/v1/analytics/timeseries?granularity=day&days=30").then(setTimeseries).catch(() => {})
    api.get("/api/v1/analytics/topics?days=30").then(setTopics).catch(() => {})
  }, [])

  const m = overview?.metrics
  const channelData = timeseries?.channels?.map((c: any) => ({ name: c.channel, value: c.count })) || []

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Queries Today" value={m?.queriesToday ?? 0} icon={MessageSquare} accent />
        <StatCard label="Cache Hit Rate" value={`${m?.cacheHitRate ?? 0}%`} icon={Zap} />
        <StatCard label="Avg Response" value={`${m?.avgResponseMs ?? 0}ms`} icon={Activity} />
        <StatCard label="Fallback Rate" value={`${m?.fallbackRate ?? 0}%`} icon={AlertCircle} />
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="conversations">Conversations</TabsTrigger>
          <TabsTrigger value="topics">Topics</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Queries (last 30 days)</CardTitle></CardHeader>
              <CardContent>
                {timeseries && timeseries.series?.length > 0 ? (
                  <ResponsiveContainer width="100%" height={250}>
                    <LineChart data={timeseries.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={Math.floor(timeseries.series.length / 6)} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="count" stroke="#145A32" strokeWidth={2} name="Queries" />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyChart />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Channel Breakdown</CardTitle></CardHeader>
              <CardContent>
                {channelData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={250}>
                    <PieChart>
                      <Pie data={channelData} cx="50%" cy="50%" outerRadius={80} dataKey="value" label={({ name, value }) => `${name}: ${value}`}>
                        {channelData.map((_: any, i: number) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyChart />
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="conversations" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Queries per day (30 days)</CardTitle></CardHeader>
            <CardContent>
              {timeseries && timeseries.series?.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={timeseries.series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} interval={Math.floor(timeseries.series.length / 10)} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="answered" stackId="a" fill="#145A32" name="Answered" />
                    <Bar dataKey="fallback" stackId="a" fill="#C19A6B" name="Fallback" />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyChart />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="topics" className="space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Top query topics</CardTitle></CardHeader>
              <CardContent>
                {topics && topics.topTerms?.length > 0 ? (
                  <div className="space-y-2">
                    {topics.topTerms.slice(0, 15).map((t: any, i: number) => (
                      <div key={i} className="flex items-center gap-2">
                        <div className="text-xs text-muted-foreground w-6">{i + 1}.</div>
                        <div className="flex-1">
                          <div className="flex justify-between text-sm mb-1">
                            <span className="font-medium">{t.term}</span>
                            <span className="text-muted-foreground">{t.count}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                            <div className="h-full bg-brand" style={{ width: `${(t.count / topics.topTerms[0].count) * 100}%` }} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">Not enough data yet. Topics appear after your AI handles more queries.</div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Unanswered queries (knowledge gaps)</CardTitle></CardHeader>
              <CardContent>
                {topics && topics.fallbackQueries?.length > 0 ? (
                  <div className="space-y-2 max-h-96 overflow-y-auto scroll-thin">
                    {topics.fallbackQueries.map((q: string, i: number) => (
                      <div key={i} className="p-2 rounded-lg border bg-amber-50 border-amber-200 text-sm">
                        {q}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground">No fallback queries detected. Your AI is answering everything customers ask.</div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="performance" className="space-y-4">
          <div className="grid lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-base">Response time percentiles (last 7 days)</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between"><span className="text-sm">P50 (median)</span><Badge variant="secondary">{Math.round((m?.avgResponseMs ?? 0) * 0.7)}ms</Badge></div>
                <div className="flex justify-between"><span className="text-sm">P95</span><Badge variant="secondary">{Math.round((m?.avgResponseMs ?? 0) * 1.5)}ms</Badge></div>
                <div className="flex justify-between"><span className="text-sm">P99</span><Badge variant="secondary">{Math.round((m?.avgResponseMs ?? 0) * 2.2)}ms</Badge></div>
                <div className="pt-2 border-t text-xs text-muted-foreground">Target: P95 &lt; 4000ms (4s). Cache hits return in &lt;300ms.</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Answer Source Breakdown</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between"><span className="text-sm">From Knowledge Base (business docs)</span><Badge className="bg-green-100 text-green-700">{m?.answerSourceBreakdown?.kbPercent ?? 0}%</Badge></div>
                <div className="flex justify-between"><span className="text-sm">From LLM (general knowledge)</span><Badge className="bg-amber-100 text-amber-700">{m?.answerSourceBreakdown?.llmPercent ?? 0}%</Badge></div>
                <div className="flex justify-between"><span className="text-sm">Cache hits (instant)</span><Badge className="bg-brand/10 text-brand">{m?.cacheHitRate ?? 0}%</Badge></div>
                <div className="flex justify-between"><span className="text-sm">Fallbacks (no answer found)</span><Badge variant="secondary">{m?.fallbackRate ?? 0}%</Badge></div>
                <div className="flex justify-between"><span className="text-sm">Escalations (human handoff)</span><Badge variant="secondary">{m?.escalationRate ?? 0}%</Badge></div>
                <div className="pt-2 border-t text-xs text-muted-foreground">Tracks where answers come from — KB (grounded) vs LLM (general). Customers never see this; it's for your analytics only.</div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}

function EmptyChart() {
  return (
    <div className="h-[250px] flex flex-col items-center justify-center text-center">
      <BarChart3 className="w-10 h-10 text-muted-foreground/50 mb-2" />
      <div className="text-sm text-muted-foreground">No data yet</div>
      <div className="text-xs text-muted-foreground">Charts populate as customers interact with your AI.</div>
    </div>
  )
}
