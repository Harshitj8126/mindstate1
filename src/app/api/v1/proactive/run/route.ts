import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { checkAndDispatchReminders, executeReminderDispatches, createDefaultReminderRules } from "@/lib/reminder-engine"
import { generateDailyInsight } from "@/lib/proactive-ai"
import { autoExecuteTier0 } from "@/lib/approval-workflow"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── POST /api/v1/proactive/run ─────────────────────────────────────────────
// Manually trigger one or more proactive actions. Body:
//   {
//     actions: ["check_reminders", "send_reminders", "generate_insight",
//               "ensure_default_rules", "auto_execute_tier0"]
//   }
//
// Used by the dashboard "Run proactive cycle now" button + by the future cron job.
// The "auto_execute_tier0" action runs Tier-0 + Tier-1 (full-auto + notify)
// AI proposals through the approval workflow without owner approval — these are
// the autonomous AI employee actions (R1 Receptionist, R4 Inventory Manager).

const schema = z.object({
  actions: z.array(
    z.enum(["check_reminders", "send_reminders", "generate_insight", "ensure_default_rules", "auto_execute_tier0"])
  ).min(1).default(["check_reminders"]),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({ actions: ["check_reminders"] }))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result: Record<string, unknown> = {}

  for (const action of parsed.data.actions) {
    try {
      if (action === "check_reminders") {
        result[action] = await checkAndDispatchReminders(ctx.tenant.id)
      } else if (action === "send_reminders") {
        result[action] = await executeReminderDispatches(ctx.tenant.id)
      } else if (action === "generate_insight") {
        result[action] = await generateDailyInsight(ctx.tenant.id)
      } else if (action === "ensure_default_rules") {
        result[action] = await createDefaultReminderRules(ctx.tenant.id, ctx.tenant.businessType)
      } else if (action === "auto_execute_tier0") {
        result[action] = await autoExecuteTier0(ctx.tenant.id)
      }
    } catch (e: any) {
      result[action] = { error: e?.message || String(e) }
    }
  }

  // Log overall run as an OwnerCommand (so it shows in the command history)
  await db.ownerCommand.create({
    data: {
      tenantId: ctx.tenant.id,
      rawCommand: `run proactive actions: ${parsed.data.actions.join(", ")}`,
      parsedIntent: "proactive_run",
      parsedParams: JSON.stringify({ actions: parsed.data.actions }),
      status: "completed",
      result: JSON.stringify(result),
    },
  }).catch(() => {})

  return json({ result })
}
