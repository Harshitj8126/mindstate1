import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION RULE EXECUTION LOG API
// GET /api/v1/automation/rules/[id]/log
// Lists the AutomationRuleExecution rows for a specific rule. The dashboard
// uses this to show "this rule fired N times in the last 24h" + drill into
// which messages triggered it + what actions were taken.
//
// Query params:
//   - page (default 1)
//   - pageSize (default 50, max 200)
//   - success (true|false) — filter by success status
//   - since (ISO date) — filter by createdAt >=
//   - until (ISO date) — filter by createdAt <=
// ════════════════════════════════════════════════════════════════════════════

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const rule = await db.automationRule.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true, name: true },
  })
  if (!rule) return errorResponse("Rule not found", 404)

  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1"))
  const pageSize = Math.min(200, Math.max(1, parseInt(sp.get("pageSize") || "50")))
  const successParam = sp.get("success")
  const since = sp.get("since")
  const until = sp.get("until")

  const where: { ruleId: string; tenantId: string; success?: boolean; createdAt?: { gte?: Date; lte?: Date } } = {
    ruleId: id,
    tenantId: ctx.tenant.id,
  }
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
    rule: { id: rule.id, name: rule.name },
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
