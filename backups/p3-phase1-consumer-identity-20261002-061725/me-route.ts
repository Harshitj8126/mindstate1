// GET /api/v1/asset/consumer/me
//
// Returns the consumer's full profile + preferences + following list.
//
// Response: {
//   consumer: {
//     id, displayName, city, state, optedInToPromo,
//     preferredCategories: string[],
//     preferredLanguage,
//     follows: [{ tenantId, storefrontName, optedInToAlerts }],
//     preferences: [{ type, isOptedIn }],
//   }
// }
//
// Auth: Bearer <firebaseIdToken> in the Authorization header.

import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getAssetConsumerFromRequest } from "@/lib/asset-consumer-auth"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(req: NextRequest) {
  const ctx = await getAssetConsumerFromRequest(req)
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    // Bump lastActiveAt — `/me` is the canonical "app opened" call from
    // the ASSET mobile app, so it's a good signal of real activity.
    await db.assetConsumer.update({
      where: { id: ctx.consumer.id },
      data: { lastActiveAt: new Date() },
    }).catch(() => { /* non-fatal */ })

    // Load follows + join the storefront name (denormalized on
    // AssetStorefront.name so we don't need a Tenant lookup).
    const follows = await db.assetConsumerFollow.findMany({
      where: { consumerId: ctx.consumer.id },
      select: {
        tenantId: true,
        storefrontId: true,
        optedInToAlerts: true,
        createdAt: true,
      },
    })

    // For follows with a storefrontId, fetch the storefront name.
    const storefrontIds = follows.map((f) => f.storefrontId).filter(Boolean) as string[]
    let storefronts: Array<{ id: string; name: string; slug: string }> = []
    if (storefrontIds.length > 0) {
      storefronts = await db.assetStorefront.findMany({
        where: { id: { in: storefrontIds } },
        select: { id: true, name: true, slug: true },
      })
    }
    const storefrontById = new Map(storefronts.map((s) => [s.id, s]))

    // Load preferences.
    const preferences = await db.assetConsumerNotificationPreference.findMany({
      where: { consumerId: ctx.consumer.id },
      select: { type: true, isOptedIn: true },
    })

    return json({
      consumer: {
        id: ctx.consumer.id,
        firebaseUid: ctx.consumer.firebaseUid,
        phone: ctx.consumer.phone,
        email: ctx.consumer.email,
        displayName: ctx.consumer.displayName,
        city: ctx.consumer.city,
        state: ctx.consumer.state,
        latitude: ctx.consumer.latitude,
        longitude: ctx.consumer.longitude,
        optedInToPromo: ctx.consumer.optedInToPromo,
        optedInAt: ctx.consumer.optedInAt,
        preferredCategories: ctx.consumer.preferredCategories
          ? JSON.parse(ctx.consumer.preferredCategories)
          : [],
        preferredLanguage: ctx.consumer.preferredLanguage,
        lastActiveAt: ctx.consumer.lastActiveAt,
        createdAt: ctx.consumer.createdAt,
        follows: follows.map((f) => {
          const storefront = f.storefrontId ? storefrontById.get(f.storefrontId) : null
          return {
            tenantId: f.tenantId,
            storefrontId: f.storefrontId,
            storefrontName: storefront?.name || null,
            storefrontSlug: storefront?.slug || null,
            optedInToAlerts: f.optedInToAlerts,
            followedAt: f.createdAt,
          }
        }),
        preferences: preferences.map((p) => ({
          type: p.type,
          isOptedIn: p.isOptedIn,
        })),
      },
    })
  } catch (err: any) {
    console.error("[consumer/me] failed:", err?.message || err)
    return errorResponse("Failed to fetch consumer profile", 500)
  }
}
