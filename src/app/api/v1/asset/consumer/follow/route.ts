// POST /api/v1/asset/consumer/follow
//
// Called when the consumer taps "Follow" on a storefront in the ASSET app.
//
// Behavior:
//   1. Verify the Firebase ID token.
//   2. Find the consumer.
//   3. Verify the tenant (business) exists + has a published storefront.
//   4. Upsert the AssetConsumerFollow (keyed by consumerId + tenantId).
//      optedInToAlerts defaults to false (muted — consumer must explicitly
//      tap the bell to turn on alerts).
//
// Request:  { firebaseIdToken: string, tenantId: string, optedInToAlerts?: boolean }
// Response: { follow: { id, tenantId, optedInToAlerts } }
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
  optedInToAlerts: z.boolean().optional(),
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
    // Verify the tenant exists + has a published storefront. We don't
    // leak information about unpublished storefronts — return 404 for both
    // "tenant doesn't exist" and "storefront not published" so the ASSET
    // app can't enumerate private tenants.
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, status: true },
    })
    if (!tenant || tenant.status !== "active") {
      return errorResponse("Business not found", 404)
    }
    const storefront = await db.assetStorefront.findUnique({
      where: { tenantId },
      select: { id: true, isPublished: true },
    })
    if (!storefront || !storefront.isPublished) {
      return errorResponse("Business not found", 404)
    }

    // Upsert the follow row (unique on consumerId + tenantId).
    const follow = await db.assetConsumerFollow.upsert({
      where: {
        consumerId_tenantId: {
          consumerId: ctx.consumer.id,
          tenantId,
        },
      },
      create: {
        consumerId: ctx.consumer.id,
        tenantId,
        storefrontId: storefront.id,
        optedInToAlerts: optedInToAlerts ?? false,
      },
      update: {
        storefrontId: storefront.id,
        // Only update optedInToAlerts if the caller explicitly passed a value.
        // (If the consumer re-follows after unfollowing, the alerts default
        // to false again — they have to re-tap the bell to turn alerts on.)
        ...(typeof optedInToAlerts === "boolean" ? { optedInToAlerts } : {}),
      },
    })

    return json({
      follow: {
        id: follow.id,
        tenantId: follow.tenantId,
        optedInToAlerts: follow.optedInToAlerts,
      },
    })
  } catch (err: any) {
    console.error("[consumer/follow] failed:", err?.message || err)
    return errorResponse("Failed to follow business", 500)
  }
}
