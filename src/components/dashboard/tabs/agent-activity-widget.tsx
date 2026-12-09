"use client"

// ─── AI Agent Activity Widget ───────────────────────────────────────────────
//
// Dashboard widget showing the AI chatbot's recent tool-call activity.
// Displays:
//   - Total actions + success rate (last 24h)
//   - Top tools used (with per-tool success rate)
//   - Recent action log (tool name, success, confirmed, timestamp)
//
// This gives the business owner visibility into what the AI chatbot is doing
// on their behalf — which tools it's calling, how often, and whether the
// actions are succeeding. This is the "closed-loop visibility" that
// enterprise customers need.

import { Activity, CheckCircle2, XCircle, Clock, Zap, TrendingUp } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { useApiQuery } from "@/hooks/use-api-query"
import { cn } from "@/lib/utils"

interface AgentStats {
  totalActions: number
  successRate: number
  topTools: Array<{ toolName: string; count: number; successRate: number }>
  recentActions: number
  mutationActions: number
  confirmedActions: number
}

interface AgentAction {
  id: string
  createdAt: string
  toolName: string
  resultSuccess: boolean
  resultError?: string
  confirmed: boolean
  conversationId?: string
}

export function AgentActivityWidget() {
  const { data: stats, isLoading: statsLoading } = useApiQuery<AgentStats>("/api/v1/agent/stats")
  const { data: actionsData, isLoading: actionsLoading } = useApiQuery<{ actions: AgentAction[]; total: number }>(
    "/api/v1/agent/actions?limit=10"
  )

  const actions = actionsData?.actions || []

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium flex items-center gap-2">
          <Activity className="w-4 h-4 text-brand" />
          AI Agent Activity
        </CardTitle>
        {stats && (
          <Badge variant="secondary" className="text-xs">
            {stats.recentActions} actions today
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {statsLoading ? (
          <div className="text-sm text-muted-foreground animate-pulse">Loading AI activity...</div>
        ) : stats ? (
          <>
            {/* Metrics row */}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground flex items-center gap-1">
                  <Zap className="w-3 h-3" />
                  Total
                </div>
                <div className="text-lg font-bold">{stats.totalActions}</div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground flex items-center gap-1">
                  <TrendingUp className="w-3 h-3" />
                  Success
                </div>
                <div className="text-lg font-bold text-green-600">{stats.successRate.toFixed(0)}%</div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Confirmed
                </div>
                <div className="text-lg font-bold">{stats.confirmedActions}</div>
              </div>
            </div>

            {/* Top tools */}
            {stats.topTools.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">Top Tools</div>
                {stats.topTools.slice(0, 3).map((tool) => (
                  <div key={tool.toolName} className="flex items-center justify-between text-sm">
                    <span className="font-mono text-xs">{tool.toolName}</span>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-xs">{tool.count}×</Badge>
                      <span className={cn("text-xs", tool.successRate >= 80 ? "text-green-600" : "text-amber-600")}>
                        {tool.successRate.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Recent actions */}
            {actionsLoading ? (
              <div className="text-xs text-muted-foreground animate-pulse">Loading recent actions...</div>
            ) : actions.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">Recent Actions</div>
                <div className="max-h-48 overflow-y-auto space-y-1">
                  {actions.map((action) => (
                    <div key={action.id} className="flex items-center gap-2 text-xs py-1 border-b last:border-0">
                      {action.resultSuccess ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-green-500 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      )}
                      <span className="font-mono text-xs truncate flex-1">{action.toolName}</span>
                      {action.confirmed && (
                        <Badge className="bg-blue-100 text-blue-700 text-xs px-1.5 py-0">confirmed</Badge>
                      )}
                      <span className="text-muted-foreground text-xs whitespace-nowrap">
                        {new Date(action.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground text-center py-4">
                <Clock className="w-6 h-6 mx-auto mb-1 opacity-50" />
                No AI actions yet. The chatbot will log its tool calls here.
              </div>
            )}
          </>
        ) : (
          <div className="text-sm text-muted-foreground">Failed to load AI activity.</div>
        )}
      </CardContent>
    </Card>
  )
}
