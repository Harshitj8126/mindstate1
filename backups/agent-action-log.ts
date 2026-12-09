// ─── Agent Action Log — unified audit trail for all AI agent tool calls ──────
//
// Logs every tool call made by the customer-facing AI agent to the
// AgentAction table (Prisma) for:
//   1. Dashboard visibility — per-tenant dashboard shows tool-call count,
//      success rate, top tools, recent actions.
//   2. Audit trail — every action is timestamped + linked to conversation +
//      message. Compliance/audit view for enterprise customers.
//   3. Anomaly detection — sudden spike in create_order failures surfaces
//      as an ops alert.
//   4. Confirmation tracking — mutation tools are logged with
//      `confirmed: true/false` so the dashboard can show which actions
//      were auto-executed vs required user confirmation.
//
// The log is modeled on the hash-chained pattern from kirana-audit-log.ts
// (tamper-evident per-tenant event chain) but simplified — no hash chain
// (the Prisma table is the source of truth; hash chains can be added later
// if enterprise customers need cryptographic proof of non-tampering).

import { db } from "./db"

export interface AgentActionLogEntry {
  tenantId: string
  conversationId?: string
  messageId?: string
  toolName: string
  args: any
  result: { success: boolean; data: any; error?: string }
  confirmed: boolean // true = user confirmed before executing (mutation tools)
  durationMs?: number
  llmModel?: string
  roundIndex?: number
}

export interface AgentActionLogResult {
  id: string
  createdAt: string
  toolName: string
  args: any
  resultSuccess: boolean
  resultError?: string
  confirmed: boolean
  conversationId?: string
}

/**
 * Log an agent action to the AgentAction table.
 * Best-effort: never throws (logging failure should not break the chatbot).
 */
export async function logAgentAction(entry: AgentActionLogEntry): Promise<string | null> {
  try {
    // Truncate args/result to avoid bloating the DB (e.g. large product catalogs)
    const argsStr = safeStringify(entry.args, 2000)
    const resultStr = safeStringify(entry.result, 4000)

    const action = await db.agentAction.create({
      data: {
        tenantId: entry.tenantId,
        conversationId: entry.conversationId || null,
        messageId: entry.messageId || null,
        toolName: entry.toolName,
        args: argsStr,
        resultSuccess: entry.result.success,
        resultError: entry.result.error || null,
        resultData: resultStr,
        confirmed: entry.confirmed,
        durationMs: entry.durationMs || null,
        llmModel: entry.llmModel || null,
        roundIndex: entry.roundIndex || null,
      },
    })
    return action.id
  } catch (err) {
    console.error("[agent-action-log] Failed to log agent action:", err)
    return null
  }
}

/**
 * Get recent agent actions for a tenant (for dashboard visibility).
 */
export async function getRecentAgentActions(
  tenantId: string,
  options?: {
    limit?: number
    offset?: number
    toolName?: string
    successOnly?: boolean
    mutationOnly?: boolean
  }
): Promise<{ actions: AgentActionLogResult[]; total: number }> {
  const limit = Math.min(100, Math.max(1, options?.limit || 20))
  const offset = Math.max(0, options?.offset || 0)

  const where: any = { tenantId }
  if (options?.toolName) where.toolName = options.toolName
  if (options?.successOnly) where.resultSuccess = true

  const [actions, total] = await Promise.all([
    db.agentAction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.agentAction.count({ where }),
  ])

  return {
    actions: actions.map((a) => ({
      id: a.id,
      createdAt: a.createdAt.toISOString(),
      toolName: a.toolName,
      args: a.args,
      resultSuccess: a.resultSuccess,
      resultError: a.resultError || undefined,
      confirmed: a.confirmed,
      conversationId: a.conversationId || undefined,
    })),
    total,
  }
}

/**
 * Get aggregated stats for a tenant (for dashboard metrics).
 */
export async function getAgentActionStats(tenantId: string): Promise<{
  totalActions: number
  successRate: number
  topTools: Array<{ toolName: string; count: number; successRate: number }>
  recentActions: number
  mutationActions: number
  confirmedActions: number
}> {
  const [totalActions, successfulActions, mutationActions, confirmedActions, recentActions, topToolsRaw] = await Promise.all([
    db.agentAction.count({ where: { tenantId } }),
    db.agentAction.count({ where: { tenantId, resultSuccess: true } }),
    db.agentAction.count({ where: { tenantId, confirmed: true } }),
    db.agentAction.count({ where: { tenantId, confirmed: true } }),
    db.agentAction.count({
      where: {
        tenantId,
        createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      },
    }),
    db.agentAction.groupBy({
      by: ["toolName"],
      where: { tenantId },
      _count: { toolName: true },
      orderBy: { _count: { toolName: "desc" } },
      take: 10,
    }),
  ])

  // Get success counts per tool
  const toolSuccessCounts = await db.agentAction.groupBy({
    by: ["toolName"],
    where: { tenantId, resultSuccess: true },
    _count: { toolName: true },
  })
  const successMap = new Map(toolSuccessCounts.map((t) => [t.toolName, t._count.toolName]))

  return {
    totalActions,
    successRate: totalActions > 0 ? (successfulActions / totalActions) * 100 : 0,
    topTools: topToolsRaw.map((t) => ({
      toolName: t.toolName,
      count: t._count.toolName,
      successRate: successMap.get(t.toolName) ? (successMap.get(t.toolName)! / t._count.toolName) * 100 : 0,
    })),
    recentActions,
    mutationActions,
    confirmedActions,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeStringify(obj: any, maxLength: number): string {
  try {
    const str = JSON.stringify(obj)
    if (str.length <= maxLength) return str
    return str.slice(0, maxLength) + '... (truncated)'
  } catch {
    return String(obj).slice(0, maxLength)
  }
}
