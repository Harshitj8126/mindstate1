import { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { parseRule, generateRuleSummary } from "@/lib/automation-engine"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION RULE DETAIL API
// GET    /api/v1/automation/rules/[id]  — detail
// PATCH  /api/v1/automation/rules/[id]  — update
// DELETE /api/v1/automation/rules/[id]  — delete
// ════════════════════════════════════════════════════════════════════════════

const VALID_FAMILIES = new Set([
  "auto_reply",
  "auto_ticket",
  "auto_assign",
  "auto_escalate",
  "auto_flag",
  "auto_notify",
])
const VALID_TRIGGERS = new Set([
  "message_received",
  "message_flagged",
  "conversation_assigned",
  "no_reply_within",
  "business_hours",
  "keyword_match",
  "pattern_match",
  "ai_escalation",
])

const patchSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional().nullable(),
  family: z.string().refine((v) => VALID_FAMILIES.has(v), "Invalid family").optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().optional(),
  triggerType: z.string().refine((v) => VALID_TRIGGERS.has(v), "Invalid triggerType").optional(),
  triggerConfig: z.record(z.string(), z.unknown()).optional(),
  conditions: z.array(z.record(z.string(), z.unknown())).optional().nullable(),
  actions: z.array(z.record(z.string(), z.unknown())).min(1).optional(),
})

function serializeRule(row: any) {
  const parsed = parseRule(row)
  return {
    id: parsed.id,
    name: parsed.name,
    description: parsed.description || generateRuleSummary(parsed),
    summary: generateRuleSummary(parsed),
    family: parsed.family,
    enabled: parsed.enabled,
    priority: parsed.priority,
    triggerType: parsed.triggerType,
    triggerConfig: parsed.triggerConfig,
    conditions: parsed.conditions,
    actions: parsed.actions,
    executionCount: parsed.executionCount,
    lastExecutedAt: parsed.lastExecutedAt ? parsed.lastExecutedAt.toISOString() : null,
    createdAt: parsed.createdAt.toISOString(),
    updatedAt: parsed.updatedAt.toISOString(),
  }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const rule = await db.automationRule.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!rule) return errorResponse("Rule not found", 404)
  return json({ rule: serializeRule(rule) })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const existing = await db.automationRule.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Rule not found", 404)

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const data = parsed.data

  // Build the update payload — only set fields that are present in the patch.
  const update: Record<string, unknown> = {}
  if (data.name !== undefined) update.name = data.name
  if (data.description !== undefined) update.description = data.description
  if (data.family !== undefined) update.family = data.family
  if (data.enabled !== undefined) update.enabled = data.enabled
  if (data.priority !== undefined) update.priority = data.priority
  if (data.triggerType !== undefined) update.triggerType = data.triggerType
  if (data.triggerConfig !== undefined) update.triggerConfig = JSON.stringify(data.triggerConfig)
  if (data.conditions !== undefined) {
    update.conditions = data.conditions && data.conditions.length > 0 ? JSON.stringify(data.conditions) : null
  }
  if (data.actions !== undefined) update.actions = JSON.stringify(data.actions)

  if (Object.keys(update).length === 0) {
    return json({ rule: serializeRule(existing) })
  }

  const updated = await db.automationRule.update({
    where: { id },
    data: update,
  })
  return json({ rule: serializeRule(updated) })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const existing = await db.automationRule.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!existing) return errorResponse("Rule not found", 404)
  await db.automationRule.delete({ where: { id } })
  return json({ ok: true, id })
}
