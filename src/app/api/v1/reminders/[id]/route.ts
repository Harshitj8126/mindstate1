import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { updateReminderRule, deleteReminderRule } from "@/lib/reminder-engine"
import { z } from "zod"

const patchSchema = z.object({
  name: z.string().optional(),
  industryType: z.string().optional(),
  triggerType: z.enum(["time_based", "event_based", "behavior_based"]).optional(),
  triggerConfig: z.record(z.string(), z.any()).optional(),
  messageTemplate: z.string().optional(),
  channel: z.string().optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const rule = await import("@/lib/reminder-engine").then((m) =>
    m.listReminderRules(ctx.tenant.id).then((rules) => rules.find((r) => r.id === id))
  )
  if (!rule) return errorResponse("Rule not found", 404)
  return json({ rule })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const updated = await updateReminderRule(ctx.tenant.id, id, parsed.data)
    return json({ rule: updated })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update rule", 500)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    await deleteReminderRule(ctx.tenant.id, id)
    return json({ success: true })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete rule", 500)
  }
}
