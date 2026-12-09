import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  listReminderRules,
  listReminderDispatches,
  createReminderRule,
  createDefaultReminderRules,
  checkAndDispatchReminders,
  executeReminderDispatches,
  type ReminderRuleInput,
} from "@/lib/reminder-engine"
import { z } from "zod"

// ─── GET /api/v1/reminders?type=rules|dispatches ─────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const type = req.nextUrl.searchParams.get("type") || "rules"
  const status = req.nextUrl.searchParams.get("status") || undefined
  const onlyActive = req.nextUrl.searchParams.get("onlyActive") === "true"

  if (type === "dispatches") {
    const dispatches = await listReminderDispatches(ctx.tenant.id, status || undefined, 100)
    return json({ dispatches, total: dispatches.length })
  }

  // Default: rules
  const rules = await listReminderRules(ctx.tenant.id, onlyActive)
  return json({ rules, total: rules.length })
}

// ─── POST /api/v1/reminders ──────────────────────────────────────────────────
// Actions:
//   { action: "create_default" }                  → seed industry defaults
//   { action: "check" }                           → run rule matchers (creates pending dispatches)
//   { action: "execute" }                         → send all pending dispatches via WhatsApp
//   { action: "create_rule", rule: {...} }        → create custom rule
const actionSchema = z.object({
  action: z.enum(["create_default", "create_rule", "check", "execute"]).default("create_rule"),
  rule: z
    .object({
      name: z.string().min(1),
      industryType: z.string().optional(),
      triggerType: z.enum(["time_based", "event_based", "behavior_based"]),
      triggerConfig: z.record(z.string(), z.any()),
      messageTemplate: z.string().min(1),
      channel: z.string().optional(),
      isActive: z.boolean().optional(),
    })
    .optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = actionSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.action === "create_default") {
      const result = await createDefaultReminderRules(ctx.tenant.id, ctx.tenant.businessType)
      return json(result, 201)
    }
    if (parsed.data.action === "check") {
      const result = await checkAndDispatchReminders(ctx.tenant.id)
      return json(result)
    }
    if (parsed.data.action === "execute") {
      const result = await executeReminderDispatches(ctx.tenant.id)
      return json(result)
    }
    // Default: create custom rule
    if (!parsed.data.rule) return errorResponse("rule payload required for create_rule action", 422)
    const rule = await createReminderRule(ctx.tenant.id, parsed.data.rule as ReminderRuleInput)
    return json({ rule }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed", 500)
  }
}
