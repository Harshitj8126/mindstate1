import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION EXECUTION LOG API
// GET /api/v1/automation/log
// Lists ALL AutomationRuleExecution rows for the tenant (across all rules).
// Used by the dashboard's global execution-log panel — filter by ruleId,
// actionType, success status, conversationId, date range.
//
// Query params:
//   - ruleId (filter by rule)
//   - actionType (filter by action type)
//   - conversationId (filter by conversation)
//   - success (true|false)
//   - since (ISO date)
//   - until (ISO date)
//   - page (default 1)
//   - pageSize (default 50, max 200)
// ════════════════════════════════════════════════════════════════════════════

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1"))
  const pageSize = Math.min(200, Math.max(1, parseInt(sp.get("pageSize") || "50")))
  const ruleId = sp.get("ruleId") || undefined
  const actionType = sp.get("actionType") || undefined
  const conversationId = sp.get("conversationId") || undefined
  const successParam = sp.get("success")
  const since = sp.get("since")
  const until = sp.get("until")

  const where: {
    tenantId: string
    ruleId?: string
    actionType?: string
    conversationId?: string
    success?: boolean
    createdAt?: { gte?: Date; lte?: Date }
  } = { tenantId: ctx.tenant.id }
  if (ruleId) where.ruleId = ruleId
  if (actionType) where.actionType = actionType
  if (conversationId) where.conversationId = conversationId
  if (successParam === "true") where.success = true
  if (successParam === "false") where.success = false
  if (since || until) {
    where.createdAt = {}
    if (since) where.createdAt.gte = new Date(since)
    if (until) where.createdAt.lte = new Date(until)
  }

  const [executions, total] = await Promise.all([
    db.automationRuleExecution.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.automationRuleExecution.count({ where }),
  ])

  return json({
    executions: executions.map((e) => ({
      id: e.id,
      ruleId: e.ruleId,
      ruleName: e.ruleName,
      conversationId: e.conversationId,
      messageId: e.messageId,
      triggerType: e.triggerType,
      triggerDetails: e.triggerDetails ? safeParse(e.triggerDetails) : null,
      actionType: e.actionType,
      actionResult: e.actionResult ? safeParse(e.actionResult) : null,
      success: e.success,
      errorMessage: e.errorMessage,
      createdAt: e.createdAt.toISOString(),
    })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  })
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}
