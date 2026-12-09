import { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { parseRule, generateRuleSummary } from "@/lib/automation-engine"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 3 — AUTOMATION RULES API
// GET  /api/v1/automation/rules          — list all rules for the tenant
// POST /api/v1/automation/rules          — create a rule manually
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

const createRuleSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  family: z.string().refine((v) => VALID_FAMILIES.has(v), "Invalid family"),
  enabled: z.boolean().optional(),
  priority: z.number().int().optional(),
  triggerType: z.string().refine((v) => VALID_TRIGGERS.has(v), "Invalid triggerType"),
  triggerConfig: z.record(z.string(), z.unknown()).default({}),
  conditions: z.array(z.record(z.string(), z.unknown())).optional(),
  actions: z.array(z.record(z.string(), z.unknown())).min(1, "At least one action is required"),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const family = sp.get("family") || undefined
  const enabled = sp.get("enabled")
  const orderBy = (sp.get("orderBy") as "priority" | "createdAt" | "executionCount") || "priority"

  const where: { tenantId: string; family?: string; enabled?: boolean } = { tenantId: ctx.tenant.id }
  if (family) where.family = family
  if (enabled === "true") where.enabled = true
  if (enabled === "false") where.enabled = false

  const rules = await db.automationRule.findMany({
    where,
    orderBy:
      orderBy === "priority"
        ? [{ priority: "asc" }, { createdAt: "asc" }]
        : orderBy === "executionCount"
          ? [{ executionCount: "desc" }]
          : [{ createdAt: "desc" }],
  })

  const parsed = rules.map(parseRule)
  // Include the plain-English summary for each rule so the UI can show
  // rules as human-readable summaries, not raw JSON.
  const serialized = parsed.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description || generateRuleSummary(r),
    summary: generateRuleSummary(r),
    family: r.family,
    enabled: r.enabled,
    priority: r.priority,
    triggerType: r.triggerType,
    triggerConfig: r.triggerConfig,
    conditions: r.conditions,
    actions: r.actions,
    executionCount: r.executionCount,
    lastExecutedAt: r.lastExecutedAt ? r.lastExecutedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }))

  return json({ rules: serialized, total: serialized.length })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createRuleSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const data = parsed.data

  // Validate triggerConfig for keyword/pattern/no_reply/business_hours.
  if (data.triggerType === "keyword_match") {
    const kw = (data.triggerConfig as { keywords?: unknown }).keywords
    if (!Array.isArray(kw) || kw.length === 0) {
      return errorResponse("keyword_match requires triggerConfig.keywords as a non-empty array", 400)
    }
  }
  if (data.triggerType === "pattern_match") {
    const pats = (data.triggerConfig as { patterns?: unknown }).patterns
    if (!Array.isArray(pats) || pats.length === 0) {
      return errorResponse("pattern_match requires triggerConfig.patterns as a non-empty array", 400)
    }
  }
  if (data.triggerType === "no_reply_within") {
    const m = Number((data.triggerConfig as { minutes?: unknown }).minutes ?? null)
    if (isNaN(m) || m <= 0) {
      return errorResponse("no_reply_within requires triggerConfig.minutes as a positive number", 400)
    }
  }
  if (data.triggerType === "business_hours") {
    const mode = String((data.triggerConfig as { mode?: unknown }).mode || "outside").toLowerCase()
    if (mode !== "inside" && mode !== "outside") {
      return errorResponse("business_hours requires triggerConfig.mode as 'inside' or 'outside'", 400)
    }
  }

  // Validate action config requirements.
  for (const action of data.actions as Array<Record<string, unknown>>) {
    const type = action.type
    const cfg = (action.config as Record<string, unknown>) || {}
    if (type === "reply" && (typeof cfg.text !== "string" || !cfg.text.trim())) {
      return errorResponse("reply action requires config.text", 400)
    }
    if (type === "assign" && (typeof cfg.assigneeId !== "string" || !cfg.assigneeId.trim())) {
      return errorResponse("assign action requires config.assigneeId", 400)
    }
    if (type === "notify" && (typeof cfg.message !== "string" || !cfg.message.trim())) {
      return errorResponse("notify action requires config.message", 400)
    }
    if (type === "send_webhook" && (typeof cfg.url !== "string" || !cfg.url.trim())) {
      return errorResponse("send_webhook action requires config.url", 400)
    }
  }

  try {
    const rule = await db.automationRule.create({
      data: {
        tenantId: ctx.tenant.id,
        name: data.name,
        description: data.description || null,
        family: data.family,
        enabled: data.enabled ?? true,
        priority: data.priority ?? 100,
        triggerType: data.triggerType,
        triggerConfig: JSON.stringify(data.triggerConfig || {}),
        conditions: data.conditions && data.conditions.length > 0 ? JSON.stringify(data.conditions) : null,
        actions: JSON.stringify(data.actions),
      },
    })

    // Ensure the automation_evaluator scheduler job exists for this tenant
    // (lazy seed — the job drives the no_reply_within + business_hours sweeps).
    await ensureAutomationEvaluatorJob(ctx.tenant.id)

    const parsed = parseRule(rule)
    return json(
      {
        rule: {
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
        },
      },
      201,
    )
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create rule", 400)
  }
}

/** Lazy-seed the automation_evaluator ScheduledJob for a tenant if it
 *  doesn't already exist. Runs every 1 minute so no_reply_within +
 *  business_hours rules get swept. */
async function ensureAutomationEvaluatorJob(tenantId: string): Promise<void> {
  const existing = await db.scheduledJob.findFirst({
    where: { tenantId, jobType: "automation_evaluator" },
    select: { id: true },
  })
  if (existing) return
  await db.scheduledJob.create({
    data: {
      tenantId,
      jobType: "automation_evaluator",
      cronPattern: "*/1 * * * *",
      config: "{}",
      nextRunAt: new Date(),
      isActive: true,
    },
  })
}
