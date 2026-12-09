import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { checkSentimentAndSuppress } from "@/lib/restaurant-erp/marketing-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/marketing/sentiment-check ───────────────────────
// Sentiment-gated suppression check (PRD §13 Trigger 8). Queries RestFeedback
// rows from the last 7 days, computes the average sentimentScore + count of
// negative-feedback rows, and returns { suppress, reason, avgSentiment,
// negativeCount, totalFeedback, action }.
//
// The caller (a scheduled campaign, the marketing dashboard, or any trigger
// that's about to send a promotional message) checks this before sending. If
// suppress=true, the campaign should be paused + the owner notified.
//
// Optional query params:
//   - scheduledCampaignId: string — pass-through for traceability

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant marketing module is only available for restaurant businesses",
      403,
    )
  }

  const sp = req.nextUrl.searchParams
  const scheduledCampaignId = sp.get("scheduledCampaignId") || undefined

  const result = await checkSentimentAndSuppress(ctx.tenant.id, scheduledCampaignId)
  return json(result, 200)
}
