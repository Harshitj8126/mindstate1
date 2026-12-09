// POST /api/v1/asset/promotion/:id/report
//
// Called by the ASSET mobile app when a consumer reports a promotion
// (long-press the notification → "Report this promotion").
//
// Request:  { firebaseIdToken, reason: "spam"|"misleading"|"inappropriate"|"other" }
// Response: { success: true, suspended: boolean, trustedRevoked: boolean }
//
// Behavior:
//   1. Verify the Firebase ID token via getAssetConsumerFromRequest.
//   2. Create an AssetPromotionReport row.
//   3. Check the 7-day report count for the tenant:
//      - 3+ reports → set assetPromoTrusted=false.
//      - 10+ reports → set assetPromoSuspended=true.
//   4. Return { success, suspended, trustedRevoked }.
//
// Auth: consumer Firebase ID token via getAssetConsumerFromRequest.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getAssetConsumerFromRequest } from "@/lib/asset-consumer-auth"
import { processPromotionReport } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 15

const bodySchema = z.object({
  firebaseIdToken: z.string().min(10),
  reason: z.enum(["spam", "misleading", "inappropriate", "other"]),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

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
    const { suspended, trustedRevoked } = await processPromotionReport(
      id,
      ctx.consumer.id,
      parsed.data.reason,
    )
    return json({ success: true, suspended, trustedRevoked })
  } catch (err: any) {
    console.error("[asset/promotion/:id/report] failed:", err?.message || err)
    return errorResponse("Failed to submit report: " + (err?.message || "unknown error"), 500)
  }
}
