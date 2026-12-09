// GET /api/v1/asset/promotion/audiences
//
// Returns the business's free audience sizes + the monthly send limit state.
//
// Response: {
//   followers: number,
//   pastInquirers: number,
//   combined: number,
//   monthlySendLimit: number,
//   monthlySendsUsed: number,
//   monthlySendsRemaining: number,
// }
//
// monthlySendLimit comes from the plan tier (student/starter: 100, growth: 500,
// professional: 2000, business: 5000, ai_chatbot: 200, ai_assistant: 1000,
// ai_employee: 5000, ai_workforce: 10000).
//
// monthlySendsUsed = sum of audienceSize for all AssetPromotion rows by this
// tenant in the current calendar month (excluding draft and cancelled).
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext, getPlanConfig } from "@/lib/api-helpers"
import { getAudienceSizes, getMonthlySendUsage } from "@/lib/asset-promotion-service"

export const runtime = "nodejs"
export const maxDuration = 15

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const [sizes, used] = await Promise.all([
      getAudienceSizes(ctx.tenant.id),
      getMonthlySendUsage(ctx.tenant.id),
    ])
    const limit = getPlanConfig(ctx.tenant.planTier).assetPromoSendLimit

    return json({
      followers: sizes.followers,
      pastInquirers: sizes.pastInquirers,
      combined: sizes.combined,
      monthlySendLimit: limit,
      monthlySendsUsed: used,
      monthlySendsRemaining: Math.max(0, limit - used),
    })
  } catch (err: any) {
    console.error("[asset/promotion/audiences] failed:", err?.message || err)
    return errorResponse("Failed to fetch audience sizes", 500)
  }
}
