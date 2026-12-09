import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// ─── GET /api/v1/copilot/metrics ─────────────────────────────────────────
// Phase E7 gap-fix #8 — Copilot telemetry dashboard metrics.
//
// Returns per-tenant success rate, time-to-completion, cost-per-task,
// tool-call count distribution, and top failure modes from the
// CopilotAgentTurn audit log.
//
// Used by the Copilot metrics section in analytics-tab.tsx.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const url = new URL(req.url)
    const days = parseInt(url.searchParams.get("days") || "30", 10)
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

    // Aggregate from CopilotAgentTurn
    const turns = await db.copilotAgentTurn.findMany({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: since } },
      select: { role: true, content: true, toolCalls: true, cost: true, latencyMs: true, iteration: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 1000,
    })

    // Compute metrics
    const totalTurns = turns.length
    const toolTurns = turns.filter((t) => t.role === "tool")
    const totalToolCalls = toolTurns.length
    const totalCost = toolTurns.reduce((sum, t) => sum + (t.cost || 0), 0)
    const avgLatencyMs = totalToolCalls > 0 ? Math.round(toolTurns.reduce((sum, t) => sum + (t.latencyMs || 0), 0) / totalToolCalls) : 0

    // Tool-call count distribution (which tools are called most)
    const toolCounts: Record<string, number> = {}
    const failureCounts: Record<string, number> = {}
    for (const turn of toolTurns) {
      try {
        const calls = turn.toolCalls ? JSON.parse(turn.toolCalls) : []
        for (const call of calls) {
          if (call.tool) {
            toolCounts[call.tool] = (toolCounts[call.tool] || 0) + 1
            if (!call.result?.success && call.result?.error) {
              failureCounts[call.tool] = (failureCounts[call.tool] || 0) + 1
            }
          }
        }
      } catch {
        // skip unparseable
      }
    }

    // Top 5 most-called tools
    const topTools = Object.entries(toolCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 5)
      .map(([tool, count]) => ({ tool, count }))

    // Top 5 failure modes
    const topFailures = Object.entries(failureCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 5)
      .map(([tool, count]) => ({ tool, count }))

    // Success rate (tools that succeeded / total tool calls)
    const successfulCalls = Object.entries(toolCounts).reduce((sum, [tool, count]) => {
      const failures = failureCounts[tool] || 0
      return sum + (count - failures)
    }, 0)
    const successRate = totalToolCalls > 0 ? successfulCalls / totalToolCalls : 0

    // Pending approvals count
    const pendingApprovals = await db.copilotPendingApproval.count({
      where: { tenantId: ctx.tenant.id, status: "pending" },
    })

    return json({
      period: `${days} days`,
      totalTurns,
      totalToolCalls,
      successRate: Math.round(successRate * 100) / 100,
      totalCost,
      avgLatencyMs,
      pendingApprovals,
      topTools,
      topFailures,
    })
  } catch (err: any) {
    return errorResponse(`Failed to fetch Copilot metrics: ${err?.message || "Unknown error"}`, 500)
  }
}
