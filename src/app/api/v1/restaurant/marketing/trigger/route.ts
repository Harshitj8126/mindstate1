import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  triggerCartAbandoned,
  triggerUsualOrderTime,
  triggerPostOrderFeedback,
  triggerSlowHourPush,
  triggerLapsedWinback,
  triggerNewMenuAnnouncement,
  triggerBirthdayAnniversary,
  checkSentimentAndSuppress,
  runScheduledMarketingJobs,
} from "@/lib/restaurant-erp/marketing-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/marketing/trigger ───────────────────────────────
// Manually trigger a specific marketing trigger (for testing or owner-
// initiated sends). Body: { triggerType, params }
//
// triggerType values:
//   - "cart_abandoned"            params: { orderId }
//   - "usual_order_time"          params: {} (runs sweep)
//   - "post_order_feedback"       params: { orderId }
//   - "slow_hour_push"            params: { discountPct, startHour, endHour, segment }
//   - "lapsed_winback"            params: { guestId, daysLapsed }
//   - "new_menu_announcement"     params: { menuItemId, segment? }
//   - "birthday_anniversary"       params: { guestId, occasion, date? }
//   - "sentiment_check"            params: { scheduledCampaignId? }
//   - "marketing_sweep"            params: {} (runs dispatcher)

const triggerSchema = z.object({
  triggerType: z.enum([
    "cart_abandoned",
    "usual_order_time",
    "post_order_feedback",
    "slow_hour_push",
    "lapsed_winback",
    "new_menu_announcement",
    "birthday_anniversary",
    "sentiment_check",
    "marketing_sweep",
  ]),
  params: z.record(z.any()).default({}),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant marketing module is only available for restaurant businesses",
      403,
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = triggerSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { triggerType, params } = parsed.data
  const tenantId = ctx.tenant.id

  let result: any
  switch (triggerType) {
    case "cart_abandoned": {
      const orderId = String((params as any).orderId ?? "")
      if (!orderId) return errorResponse("params.orderId is required", 422)
      result = await triggerCartAbandoned(tenantId, orderId)
      break
    }
    case "usual_order_time": {
      result = await triggerUsualOrderTime(tenantId)
      break
    }
    case "post_order_feedback": {
      const orderId = String((params as any).orderId ?? "")
      if (!orderId) return errorResponse("params.orderId is required", 422)
      result = await triggerPostOrderFeedback(tenantId, orderId)
      break
    }
    case "slow_hour_push": {
      const cfg = (params as any) || {}
      if (typeof cfg.discountPct !== "number" || typeof cfg.startHour !== "number" || typeof cfg.endHour !== "number" || typeof cfg.segment !== "string") {
        return errorResponse(
          "params.discountPct, startHour, endHour, segment are all required for slow_hour_push",
          422,
        )
      }
      result = await triggerSlowHourPush(tenantId, {
        discountPct: cfg.discountPct,
        startHour: cfg.startHour,
        endHour: cfg.endHour,
        segment: cfg.segment,
        message: cfg.message,
      })
      break
    }
    case "lapsed_winback": {
      const guestId = String((params as any).guestId ?? "")
      const daysLapsed = Number((params as any).daysLapsed)
      if (!guestId || !Number.isFinite(daysLapsed)) {
        return errorResponse("params.guestId and params.daysLapsed are required", 422)
      }
      result = await triggerLapsedWinback(tenantId, guestId, daysLapsed)
      break
    }
    case "new_menu_announcement": {
      const menuItemId = String((params as any).menuItemId ?? "")
      const segment = (params as any).segment ?? "all"
      if (!menuItemId) return errorResponse("params.menuItemId is required", 422)
      result = await triggerNewMenuAnnouncement(tenantId, menuItemId, String(segment))
      break
    }
    case "birthday_anniversary": {
      const guestId = String((params as any).guestId ?? "")
      const occasion = String((params as any).occasion ?? "")
      const date = (params as any).date
      if (!guestId || (occasion !== "birthday" && occasion !== "anniversary")) {
        return errorResponse(
          "params.guestId is required and params.occasion must be 'birthday' or 'anniversary'",
          422,
        )
      }
      result = await triggerBirthdayAnniversary(
        tenantId,
        guestId,
        occasion as "birthday" | "anniversary",
        date,
      )
      break
    }
    case "sentiment_check": {
      const campaignId = (params as any).scheduledCampaignId
      result = await checkSentimentAndSuppress(tenantId, campaignId)
      // sentiment_check returns a plain object (not ServiceResult)
      return json(result, 200)
    }
    case "marketing_sweep": {
      result = await runScheduledMarketingJobs(tenantId)
      break
    }
    default:
      return errorResponse(`Unknown triggerType: ${triggerType}`, 422)
  }

  await logEvent({
    tenantId,
    eventType: "restaurant_marketing_manual_trigger",
    properties: {
      triggerType,
      success: result.success === true,
      params,
    },
  }).catch(() => {})

  if (!result.success) return errorResponse(result.error, 400)
  return json(result.data, 200)
}
