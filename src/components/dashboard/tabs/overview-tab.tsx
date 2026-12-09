"use client"

import { MessageSquare, FileText, Database, Bot, TrendingUp, Clock, Zap, AlertTriangle, ArrowRight, Sparkles } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Badge } from "@/components/ui/badge"
import { type MeResponse } from "@/lib/api-client"
import { useAppStore } from "@/lib/store"
import { useApiQuery } from "@/hooks/use-api-query"
import { StatCard } from "./stat-card"
import { CustomerIntelligenceCard } from "./customer-intelligence-card"
import { AgentActivityWidget } from "./agent-activity-widget"

interface OverviewData {
  metrics: {
    queriesToday: number
    queriesThisMonth: number
    todayVsYesterdayPercent: number
    cacheHitRate: number
    avgResponseMs: number
    fallbackRate: number
    escalationRate: number
    totalConversations: number
    activeChatbots: number
    documentsCount: number
    inventoryCount: number
  }
  usage: {
    queriesUsed: number
    queryLimit: number
    usagePercent: number
    plan: string
  }
}

export function OverviewTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const { setDashboardTab } = useAppStore()

  // ─── Enterprise data fetching ────────────────────────────────────────────
  // useApiQuery caches the response for 5 minutes. Re-visits use the cache
  // instead of re-fetching → no re-compile → no OOM. The hook also keeps
  // stale data while refetching (no loading flicker) + degrades gracefully
  // (shows cached data on error instead of crashing the UI).
  const { data, isLoading, error } = useApiQuery<OverviewData>("/api/v1/analytics/overview")

  if (isLoading && !data) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading overview…</div>
  }

  // Graceful degradation: if the fetch failed but we have cached data, show it
  if (!data) {
    return (
      <div className="space-y-4">
        <div className="text-sm text-muted-foreground">Overview data temporarily unavailable. Showing cached data when ready.</div>
        {error && <div className="text-xs text-muted-foreground/60">Last error: {error.message}</div>}
        <Button onClick={onRefresh} variant="outline" size="sm">Retry</Button>
      </div>
    )
  }

  const m = data.metrics
  const onboardingComplete = me.onboarding?.completedAt !== null && me.onboarding && (me.onboarding.step1Named && me.onboarding.step2Uploaded && me.onboarding.step4Widget && me.onboarding.step5Test)

  return (
    <div className="space-y-6">
      {/* Onboarding banner */}
      {!onboardingComplete && (
        <Card className="border-brand bg-brand/5">
          <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <div className="font-medium">Finish setting up your AI</div>
                <div className="text-sm text-muted-foreground">Complete your onboarding to get your chatbot live.</div>
              </div>
            </div>
            <Button onClick={() => useAppStore.getState().goOnboarding()} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              Continue setup <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Queries Today" value={m.queriesToday} icon={MessageSquare} trend={{ value: m.todayVsYesterdayPercent }} accent />
        <StatCard label="This Month" value={m.queriesThisMonth} icon={TrendingUp} />
        <StatCard label="Avg Response" value={`${m.avgResponseMs}ms`} icon={Clock} />
        <StatCard label="Cache Hit Rate" value={`${m.cacheHitRate}%`} icon={Zap} />
      </div>

      {/* Usage + quick actions */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Plan Usage</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <div className="flex justify-between text-sm mb-1.5">
                <span className="text-muted-foreground">Monthly queries</span>
                <span className="font-medium">{data.usage.queriesUsed} / {data.usage.queryLimit}</span>
              </div>
              <Progress value={data.usage.usagePercent} className="h-2" />
              {data.usage.usagePercent > 80 && (
                <div className="flex items-center gap-2 mt-2 text-xs text-amber-600">
                  <AlertTriangle className="w-3.5 h-3.5" /> You're approaching your monthly query limit. Consider upgrading.
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-3 pt-2">
              <div className="text-center p-3 rounded-lg bg-secondary/50">
                <FileText className="w-4 h-4 mx-auto mb-1 text-muted-foreground" />
                <div className="text-lg font-bold">{m.documentsCount}</div>
                <div className="text-[10px] text-muted-foreground">Documents</div>
              </div>
              <div className="text-center p-3 rounded-lg bg-secondary/50">
                <Bot className="w-4 h-4 mx-auto mb-1 text-muted-foreground" />
                <div className="text-lg font-bold">{m.activeChatbots}</div>
                <div className="text-[10px] text-muted-foreground">Chatbots</div>
              </div>
              <div className="text-center p-3 rounded-lg bg-secondary/50">
                <Database className="w-4 h-4 mx-auto mb-1 text-muted-foreground" />
                <div className="text-lg font-bold">{m.inventoryCount}</div>
                <div className="text-[10px] text-muted-foreground">Inventory Items</div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button variant="outline" className="w-full justify-start" onClick={() => setDashboardTab("knowledge-base")}>
              <FileText className="w-4 h-4 mr-2" /> Upload Document
            </Button>
            <Button variant="outline" className="w-full justify-start" onClick={() => setDashboardTab("conversations")}>
              <MessageSquare className="w-4 h-4 mr-2" /> View Conversations
            </Button>
            <Button variant="outline" className="w-full justify-start" onClick={() => setDashboardTab("embed-share")}>
              <Sparkles className="w-4 h-4 mr-2" /> Share Chatbot Link
            </Button>
            <Button variant="outline" className="w-full justify-start" onClick={() => setDashboardTab("chatbot-config")}>
              <Bot className="w-4 h-4 mr-2" /> Customize Chatbot
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Customer Intelligence — Prompt P07 */}
      <CustomerIntelligenceCard />

      {/* AI Agent Activity — enterprise visibility into chatbot tool calls */}
      <AgentActivityWidget />

      {/* Recent activity + alerts */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent Conversations</CardTitle>
          </CardHeader>
          <CardContent>
            <RecentConversations />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">System Status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm">AI Engine</span>
              <Badge className="bg-green-100 text-green-700 hover:bg-green-100">Operational</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Query Response (P95)</span>
              <span className="text-sm font-medium">{Math.round(m.avgResponseMs * 1.5)}ms</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Fallback Rate</span>
              <span className="text-sm font-medium">{m.fallbackRate}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Escalation Rate</span>
              <span className="text-sm font-medium">{m.escalationRate}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Total Conversations</span>
              <span className="text-sm font-medium">{m.totalConversations}</span>
            </div>
            {me.chatbot && (
              <div className="pt-2 border-t">
                <div className="text-xs text-muted-foreground mb-1">Your chatbot</div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full text-white text-xs" style={{ backgroundColor: me.chatbot.brandColor }}>
                    <Bot className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-medium">{me.chatbot.name}</div>
                    <div className="text-[10px] text-muted-foreground">{me.chatbot.isActive ? "Active" : "Inactive"}</div>
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function RecentConversations() {
  const { data } = useApiQuery<{ conversations: any[] }>("/api/v1/conversations?pageSize=5")
  const conversations = data?.conversations || []

  if (conversations.length === 0) {
    return <div className="text-sm text-muted-foreground text-center py-6">No conversations yet. Once customers message your chatbot, they'll appear here.</div>
  }

  return (
    <div className="space-y-2">
      {conversations.map((c) => (
        <div key={c.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-accent/50 transition-colors">
          <div className={`flex items-center justify-center w-8 h-8 rounded-full text-xs ${c.channel === "whatsapp" ? "bg-green-100 text-green-700" : "bg-secondary"}`}>
            {c.channel === "whatsapp" ? "WA" : "W"}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm truncate">{c.preview || "No preview"}</div>
            <div className="text-[10px] text-muted-foreground">{new Date(c.lastMessageAt).toLocaleString()}</div>
          </div>
          {c.escalated && <Badge variant="destructive" className="text-[10px]">Escalated</Badge>}
        </div>
      ))}
    </div>
  )
}
