import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { triggerSlowHourPush } from "@/lib/restaurant-erp/marketing-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/marketing/slow-hour-push ────────────────────────
// Owner-configured flash-discount push to opted-in nearby customers during
// slow hours. PRD §13 Trigger 4.
//
// Body: { discountPct, startHour, endHour, segment, message? }
//   - discountPct: number (1-100) — the discount to advertise
//   - startHour: number (0-23) — start of the slow-hour window
//   - endHour: number (0-23) — end of the slow-hour window (exclusive)
//   - segment: "delivery" | "dine_in" | "takeaway" | "all"
//   - message?: string — optional message override

const slowHourPushSchema = z.object({
  discountPct: z.number().min(1).max(100),
  startHour: z.number().int().min(0).max(23),
  endHour: z.number().int().min(0).max(24),
  segment: z.string().min(1),
  message: z.string().optional(),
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
  const parsed = slowHourPushSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { discountPct, startHour, endHour, segment, message } = parsed.data
  if (endHour <= startHour) {
    return errorResponse(
      "endHour must be > startHour (the slow-hour window must have positive duration)",
      422,
    )
  }

  const result = await triggerSlowHourPush(ctx.tenant.id, {
    discountPct,
    startHour,
    endHour,
    segment,
    message,
  })
  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_marketing_slow_hour_push_triggered",
    properties: {
      discountPct,
      startHour,
      endHour,
      segment,
      sent: result.data.sent,
      skipped: result.data.skipped,
      inWindow: result.data.inWindow,
    },
  }).catch(() => {})

  return json(result.data, 200)
}
