// POST /api/v1/asset/consumer/unfollow
//
// Behavior: deletes the AssetConsumerFollow row for the consumer + tenant.
//
// Request:  { firebaseIdToken: string, tenantId: string }
// Response: { success: true }
//
// Auth: Bearer <firebaseIdToken> in the Authorization header OR in the body.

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
  const { tenantId } = parsed.data

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    await db.assetConsumerFollow.deleteMany({
      where: {
        consumerId: ctx.consumer.id,
        tenantId,
      },
    })

    return json({ success: true })
  } catch (err: any) {
    console.error("[consumer/unfollow] failed:", err?.message || err)
    return errorResponse("Failed to unfollow business", 500)
  }
}
