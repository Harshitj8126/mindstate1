// POST /api/v1/asset/consumer/promo-opt-in
//
// Called when the consumer toggles "Receive promotional offers" in the
// ASSET app settings. Default: optedInToPromo=false. The consumer must
// explicitly opt in (DPDP-compliant).
//
// Behavior:
//   If optedIn=true:
//     - Set optedInToPromo=true + optedInAt=now().
//     - Upsert AssetConsumerNotificationPreference for type="promo_global"
//       with isOptedIn=true.
//     - For each category in `categories`, upsert preference with
//       type=`promo_<category>`, isOptedIn=true.
//   If optedIn=false:
//     - Set optedInToPromo=false.
//     - Set ALL AssetConsumerNotificationPreference rows for this consumer
//       with type starting with "promo_" to isOptedIn=false.
//
// Request:  { firebaseIdToken: string, optedIn: boolean, categories?: string[] }
// Response: { consumer: { optedInToPromo, preferences: [{ type, isOptedIn }] } }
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
  optedIn: z.boolean(),
  categories: z.array(z.string().min(1).max(50)).max(20).optional(),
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
  const { optedIn, categories } = parsed.data

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    if (optedIn) {
      // 1. Flip the global opt-in flag.
      await db.assetConsumer.update({
        where: { id: ctx.consumer.id },
        data: {
          optedInToPromo: true,
          optedInAt: new Date(),
        },
      })

      // 2. Upsert preferences: always "promo_global", plus one per category.
      const prefTypes = new Set<string>(["promo_global"])
      for (const cat of categories || []) {
        // Normalize to lowercase + sanitize (no whitespace, max 50 chars).
        const type = `promo_${cat.toLowerCase().replace(/\s+/g, "_").slice(0, 50)}`
        prefTypes.add(type)
      }

      for (const type of prefTypes) {
        await db.assetConsumerNotificationPreference.upsert({
          where: {
            consumerId_type: {
              consumerId: ctx.consumer.id,
              type,
            },
          },
          create: {
            consumerId: ctx.consumer.id,
            type,
            isOptedIn: true,
          },
          update: {
            isOptedIn: true,
          },
        })
      }
    } else {
      // 1. Flip the global opt-in flag.
      await db.assetConsumer.update({
        where: { id: ctx.consumer.id },
        data: { optedInToPromo: false },
      })

      // 2. Set all promo_* preferences to isOptedIn=false.
      await db.assetConsumerNotificationPreference.updateMany({
        where: {
          consumerId: ctx.consumer.id,
          type: { startsWith: "promo_" },
        },
        data: { isOptedIn: false },
      })
    }

    // Return the updated preferences.
    const preferences = await db.assetConsumerNotificationPreference.findMany({
      where: {
        consumerId: ctx.consumer.id,
        type: { startsWith: "promo_" },
      },
      select: { type: true, isOptedIn: true },
    })

    return json({
      consumer: {
        optedInToPromo: optedIn,
        preferences,
      },
    })
  } catch (err: any) {
    console.error("[consumer/promo-opt-in] failed:", err?.message || err)
    return errorResponse("Failed to update promo opt-in", 500)
  }
}
