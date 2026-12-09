import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// ─── GET /api/v1/ops/ai-employee/roi ─────────────────────────────────────
// Phase F4 — Per-role ROI summary.
//
// Returns per-role ROI: total actions, total cost, total value, net,
// approval rate. Aggregated from AiActionProposal rows for the current month.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const url = new URL(req.url)
    const days = parseInt(url.searchParams.get("days") || "30", 10)
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

    // Get all proposals for this tenant in the period
    const proposals = await db.aiActionProposal.findMany({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: since } },
      select: {
        roleId: true, proposalType: true, status: true,
        estimatedCostPaise: true, estimatedValuePaise: true,
        createdAt: true,
      },
    })

    // Get all action logs for this tenant in the period
    const logs = await db.aiActionLog.findMany({
      where: { tenantId: ctx.tenant.id, createdAt: { gte: since } },
      select: { roleId: true, actionType: true, behaviorMode: true, result: true, duration: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    })

    // Per-role ROI
    const roleIds = ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]
    const roleRoi = roleIds.map((roleId) => {
      const roleProposals = proposals.filter((p) => p.roleId === roleId)
      const executed = roleProposals.filter((p) => p.status === "executed")
      const approved = roleProposals.filter((p) => p.status === "approved" || p.status === "executed")
      const rejected = roleProposals.filter((p) => p.status === "rejected")
      const pending = roleProposals.filter((p) => p.status === "pending")

      const totalCost = executed.reduce((sum, p) => sum + (p.estimatedCostPaise || 0), 0)
      const totalValue = executed.reduce((sum, p) => sum + (p.estimatedValuePaise || 0), 0)
      const approvalRate = roleProposals.length > 0
        ? Math.round((approved.length / roleProposals.length) * 100) / 100
        : 0

      return {
        roleId,
        totalProposals: roleProposals.length,
        executed: executed.length,
        approved: approved.length,
        rejected: rejected.length,
        pending: pending.length,
        approvalRate,
        totalCostPaise: totalCost,
        totalValuePaise: totalValue,
        netValuePaise: totalValue - totalCost,
        totalCostInr: (totalCost / 100).toFixed(2),
        totalValueInr: (totalValue / 100).toFixed(2),
        netValueInr: ((totalValue - totalCost) / 100).toFixed(2),
      }
    })

    // Overall summary
    const totalProposals = proposals.length
    const totalExecuted = proposals.filter((p) => p.status === "executed").length
    const totalCost = proposals.filter((p) => p.status === "executed").reduce((sum, p) => sum + (p.estimatedCostPaise || 0), 0)
    const totalValue = proposals.filter((p) => p.status === "executed").reduce((sum, p) => sum + (p.estimatedValuePaise || 0), 0)

    return json({
      period: `${days} days`,
      summary: {
        totalProposals,
        totalExecuted,
        totalCostPaise: totalCost,
        totalValuePaise: totalValue,
        netValuePaise: totalValue - totalCost,
        totalCostInr: (totalCost / 100).toFixed(2),
        totalValueInr: (totalValue / 100).toFixed(2),
        netValueInr: ((totalValue - totalCost) / 100).toFixed(2),
      },
      roles: roleRoi,
      recentLogs: logs.map((l) => ({
        roleId: l.roleId,
        actionType: l.actionType,
        behaviorMode: l.behaviorMode,
        result: l.result,
        duration: l.duration,
        createdAt: l.createdAt,
      })),
    })
  } catch (err: any) {
    return errorResponse(`Failed to fetch ROI: ${err?.message || "Unknown error"}`, 500)
  }
}
