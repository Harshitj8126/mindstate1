// POST /api/v1/asset/promotion/audience-estimate
//
// Live audience-size estimator for paid audiences. Called as the business
// toggles targeting filters in Step 2 of the 5-step wizard.
//
// Request:  { city?, categories?, recencyDays?, excludeFollowers?, excludeInquirers?, excludeRecentClicks? }
// Response: {
//   audienceSize: number,
//   costEstimate: { perSendPaise, subtotalPaise, platformFeePaise, totalPaise },
//   walletBalancePaise: number,
//   additionalPaymentNeededPaise: number,
// }
//
// Caching: the result is cached for 60 seconds per filter set (in-memory Map
// keyed by the JSON of the filters) in the service layer to avoid
// hammering the DB on every keystroke.
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTargetedAudienceSize, type AudienceCriteria } from "@/lib/asset-promotion-service"
import { calculatePromoCost, formatPaiseAsInr } from "@/lib/asset-promotion-pricing"
import { getWalletBalance } from "@/lib/asset-promotion-wallet"

export const runtime = "nodejs"
export const maxDuration = 30  // 30s — audience query can be slow for big cities

const bodySchema = z.object({
  city: z.string().min(1).max(100).optional(),
  categories: z.array(z.string().min(1).max(50)).max(20).optional(),
  recencyDays: z.number().int().min(1).max(365).optional(),
  excludeFollowers: z.boolean().optional(),
  excludeInquirers: z.boolean().optional(),
  excludeRecentClicks: z.boolean().optional(),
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
    const criteria: AudienceCriteria = parsed.data
    const [audienceSize, walletBalance] = await Promise.all([
      getTargetedAudienceSize(ctx.tenant.id, criteria),
      getWalletBalance(ctx.tenant.id),
    ])
    const cost = calculatePromoCost(audienceSize)
    const additionalNeeded = Math.max(0, cost.totalPaise - walletBalance)

    return json({
      audienceSize,
      costEstimate: {
        perSendPaise: cost.perSendPaise,
        perSendInr: formatPaiseAsInr(cost.perSendPaise),
        subtotalPaise: cost.subtotalPaise,
        subtotalInr: formatPaiseAsInr(cost.subtotalPaise),
        platformFeePaise: cost.platformFeePaise,
        platformFeeInr: formatPaiseAsInr(cost.platformFeePaise),
        totalPaise: cost.totalPaise,
        totalInr: formatPaiseAsInr(cost.totalPaise),
      },
      walletBalancePaise: walletBalance,
      walletBalanceInr: formatPaiseAsInr(walletBalance),
      additionalPaymentNeededPaise: additionalNeeded,
      additionalPaymentNeededInr: formatPaiseAsInr(additionalNeeded),
    })
  } catch (err: any) {
    console.error("[asset/promotion/audience-estimate] failed:", err?.message || err)
    return errorResponse("Failed to estimate audience: " + (err?.message || "unknown error"), 500)
  }
}
