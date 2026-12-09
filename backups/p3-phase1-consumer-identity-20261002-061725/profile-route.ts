// PATCH /api/v1/asset/consumer/profile
//
// Called when the consumer edits their profile in the ASSET app settings.
//
// Behavior:
//   1. Verify the Firebase ID token.
//   2. Find the consumer.
//   3. Update the AssetConsumer row with the provided fields.
//   4. Bump lastActiveAt (real activity signal).
//
// Request:  {
//   firebaseIdToken: string,
//   displayName?: string,
//   city?: string,
//   preferredCategories?: string[],   // JSON array of business types
//   preferredLanguage?: string,
//   latitude?: number,
//   longitude?: number,
// }
// Response: { consumer: { id, displayName, city, preferredCategories, preferredLanguage, latitude, longitude } }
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
  displayName: z.string().min(1).max(100).optional(),
  city: z.string().min(1).max(100).optional(),
  state: z.string().min(1).max(100).optional(),
  preferredCategories: z.array(z.string().max(50)).max(20).optional(),
  preferredLanguage: z.string().min(2).max(10).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
})

export async function PATCH(req: NextRequest) {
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

  const ctx = await getAssetConsumerFromRequest(req, {
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  try {
    // Build the patch — only fields the caller explicitly provided.
    const patch: Record<string, any> = { lastActiveAt: new Date() }
    if (parsed.data.displayName !== undefined) patch.displayName = parsed.data.displayName
    if (parsed.data.city !== undefined) patch.city = parsed.data.city
    if (parsed.data.state !== undefined) patch.state = parsed.data.state
    if (parsed.data.preferredCategories !== undefined) {
      patch.preferredCategories = JSON.stringify(parsed.data.preferredCategories)
    }
    if (parsed.data.preferredLanguage !== undefined) patch.preferredLanguage = parsed.data.preferredLanguage
    if (parsed.data.latitude !== undefined) patch.latitude = parsed.data.latitude
    if (parsed.data.longitude !== undefined) patch.longitude = parsed.data.longitude

    const updated = await db.assetConsumer.update({
      where: { id: ctx.consumer.id },
      data: patch,
      select: {
        id: true,
        displayName: true,
        city: true,
        state: true,
        preferredCategories: true,
        preferredLanguage: true,
        latitude: true,
        longitude: true,
      },
    })

    return json({
      consumer: {
        ...updated,
        preferredCategories: updated.preferredCategories
          ? JSON.parse(updated.preferredCategories)
          : [],
      },
    })
  } catch (err: any) {
    console.error("[consumer/profile] failed:", err?.message || err)
    return errorResponse("Failed to update profile", 500)
  }
}
