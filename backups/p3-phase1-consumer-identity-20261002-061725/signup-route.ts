// POST /api/v1/asset/consumer/signup
//
// Called by the ASSET mobile app on first launch after Firebase Auth
// completes. Find-or-creates an AssetConsumer row keyed by firebaseUid +
// returns the consumer profile.
//
// Auth: Bearer <firebaseIdToken> in the Authorization header OR
//       firebaseIdToken in the JSON body (the ASSET app can use either).
//
// Request:  { firebaseIdToken: string, displayName?: string, city?: string, preferredLanguage?: string }
// Response: { consumer: { id, firebaseUid, phone, email, displayName, city, optedInToPromo, createdAt } }
//
// Idempotent: subsequent calls with the same firebaseUid return the existing
// consumer row. The `displayName` / `city` / `preferredLanguage` from the
// request body are applied ONLY on first creation — for updates, use
// PATCH /api/v1/asset/consumer/profile.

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
  preferredLanguage: z.string().min(2).max(10).optional(),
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

  // Verify the Firebase ID token + find-or-create the consumer.
  const ctx = await getAssetConsumerFromRequest(req, {
    profile: {
      displayName: parsed.data.displayName,
      city: parsed.data.city,
      preferredLanguage: parsed.data.preferredLanguage,
    },
    allowBodyToken: true,
    body: parsed.data,
  })
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }

  // Bump lastActiveAt on signup (real activity signal).
  await db.assetConsumer.update({
    where: { id: ctx.consumer.id },
    data: { lastActiveAt: new Date() },
  }).catch((err: any) => {
    console.error("[consumer/signup] failed to bump lastActiveAt:", err?.message)
  })

  return json({
    consumer: {
      id: ctx.consumer.id,
      firebaseUid: ctx.consumer.firebaseUid,
      phone: ctx.consumer.phone,
      email: ctx.consumer.email,
      displayName: ctx.consumer.displayName,
      city: ctx.consumer.city,
      optedInToPromo: ctx.consumer.optedInToPromo,
      createdAt: ctx.consumer.createdAt,
    },
    isNewConsumer: ctx.isNewConsumer,
  })
}
