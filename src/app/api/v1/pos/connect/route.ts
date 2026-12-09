import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import { POS_TYPES } from "@/lib/plans"
import { z } from "zod"

const connectSchema = z.object({
  posType: z.string(),
  syncIntervalMinutes: z.number().min(1).max(1440).optional(),
  config: z.record(z.string(), z.any()).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const plan = getPlanConfig(ctx.tenant.planTier)
  if (plan.maxPosConnections === 0) {
    return errorResponse(`Your ${plan.name} plan does not include POS sync. Upgrade to Professional or higher.`, 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = connectSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  const { posType, syncIntervalMinutes, config } = parsed.data

  const posDef = POS_TYPES.find((p) => p.id === posType)
  if (!posDef) return errorResponse("Unsupported POS type", 400)

  // Upsert connection (one per tenant for now)
  const existing = await db.posConnection.findFirst({ where: { tenantId: ctx.tenant.id } })
  const connection = existing
    ? await db.posConnection.update({
        where: { id: existing.id },
        data: {
          posType,
          syncIntervalMinutes: syncIntervalMinutes || 15,
          config: JSON.stringify(config || {}),
          status: "connected",
        },
      })
    : await db.posConnection.create({
        data: {
          tenantId: ctx.tenant.id,
          posType,
          syncIntervalMinutes: syncIntervalMinutes || 15,
          config: JSON.stringify(config || {}),
          status: "connected",
        },
      })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "sync_completed",
    properties: { posType, action: "connected" },
  })

  return json({ connection, message: `${posDef.name} connected successfully. First sync will complete shortly.` })
}
