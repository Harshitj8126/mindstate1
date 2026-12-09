// POST /api/v1/asset/promotion/lookalike
//
// Create a lookalike audience from a seed (followers, past inquirers, or
// high-value customers).
//
// Request:  { sourceType: "followers" | "past_inquirers" | "high_value_customers" }
// Response: { lookalike: { id, sourceCount, lookalikeCount, createdAt } }
//
// Behavior:
//   1. Get the seed audience.
//   2. If seed count < 50, return 422.
//   3. Compute the lookalike (city + category overlap scoring).
//   4. Cache the result in AssetLookalikeAudience.
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { computeLookalikeAudience } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 60

const bodySchema = z.object({
  sourceType: z.enum(["followers", "past_inquirers", "high_value_customers"]),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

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

  try {
    const result = await computeLookalikeAudience(ctx.tenant.id, parsed.data.sourceType)
    return json({ lookalike: result }, 201)
  } catch (err: any) {
    if (/at least 50/i.test(err?.message || "")) {
      return errorResponse(err.message, 422)
    }
    console.error("[asset/promotion/lookalike] failed:", err?.message || err)
    return errorResponse("Failed to compute lookalike: " + (err?.message || "unknown error"), 500)
  }
}
