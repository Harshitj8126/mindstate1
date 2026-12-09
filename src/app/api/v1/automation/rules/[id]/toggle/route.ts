import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { parseRule, generateRuleSummary } from "@/lib/automation-engine"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION RULE TOGGLE API
// POST /api/v1/automation/rules/[id]/toggle
// Body: { enabled: boolean }
// Enables or disables the rule. A disabled rule is skipped by the
// evaluateRules loop (the where clause filters `enabled: true`).
// ════════════════════════════════════════════════════════════════════════════

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const enabled = body.enabled === true || body.enabled === "true"
  const disabled = body.enabled === false || body.enabled === "false"
  if (!enabled && !disabled) {
    return errorResponse("Body must include { enabled: boolean }", 400)
  }

  const existing = await db.automationRule.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!existing) return errorResponse("Rule not found", 404)

  const updated = await db.automationRule.update({
    where: { id },
    data: { enabled },
  })

  const parsed = parseRule(updated)
  return json({
    rule: {
      id: parsed.id,
      name: parsed.name,
      enabled: parsed.enabled,
      family: parsed.family,
      triggerType: parsed.triggerType,
      summary: generateRuleSummary(parsed),
    },
  })
}
