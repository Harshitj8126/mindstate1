// POST /api/v1/asset/consumer/alerts-toggle
//
// Called when the consumer toggles the bell on a followed storefront.
//
// Behavior: updates the AssetConsumerFollow.optedInToAlerts field.
//
// Request:  { firebaseIdToken: string, tenantId: string, optedInToAlerts: boolean }
// Response: { success: true, optedInToAlerts: boolean }
//
// Auth: Bearer <firebaseIdToken> in the Authorization header OR in the body.
// If the consumer isn't following the business, returns 404.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getAssetConsumerFromRequest } from "@/lib/asset-consumer-auth"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

const bodySchema = z.object({
  firebaseIdToken: z.string().min(10),
  tenantId: z.string().min(1).max(100),
  optedInToAlerts: z.boolean(),
})

export async function POST(req: NextRequest) {
  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse("Invalid JSON body", 422)
  }

  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(`Invalid input: ${parsed.error.issues[0]?.message || "validation failed"}`, 422)
  }
  const { tenantId, optedInToAlerts } = parsed.data

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    // Find the follow row. If it doesn't exist, return 404 (the consumer
    // needs to follow first before toggling alerts).
    const follow = await db.assetConsumerFollow.findUnique({
      where: {
        consumerId_tenantId: {
          consumerId: ctx.consumer.id,
          tenantId,
        },
      },
    })
    if (!follow) {
      return errorResponse("Not following this business. Follow it first.", 404)
    }

    await db.assetConsumerFollow.update({
      where: { id: follow.id },
      data: { optedInToAlerts },
    })

    return json({ success: true, optedInToAlerts })
  } catch (err: any) {
    console.error("[consumer/alerts-toggle] failed:", err?.message || err)
    return errorResponse("Failed to toggle alerts", 500)
  }
}
