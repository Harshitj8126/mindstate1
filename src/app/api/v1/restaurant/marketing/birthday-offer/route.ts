import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { scheduleBirthdayForNextYear } from "@/lib/restaurant-erp/marketing-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/restaurant/marketing/birthday-offer ───────────────────────
// Send a birthday/anniversary offer to a guest (PRD §13 Trigger 7) AND
// schedule a ScheduledJob to fire on the same month/day next year, so the
// owner doesn't need to re-configure the trigger annually.
//
// Because the schema can't be modified (no `birthday` column on
// RestGuestProfile), the occasion + date are passed in the body — the future
// UI will capture + persist these elsewhere (e.g., notes JSON on the guest
// profile). For now, this route is the canonical entry point.
//
// Body: { guestId, occasion, date }
//   - guestId: string
//   - occasion: "birthday" | "anniversary"
//   - date: ISO 8601 date string (e.g., "2026-04-15") or full datetime

const birthdayOfferSchema = z.object({
  guestId: z.string().min(1, "guestId is required"),
  occasion: z.enum(["birthday", "anniversary"]),
  date: z.string().min(1, "date is required"),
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
  const parsed = birthdayOfferSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { guestId, occasion, date } = parsed.data

  // Validate the date parses
  const dateObj = new Date(date)
  if (isNaN(dateObj.getTime())) {
    return errorResponse("Invalid date format — use ISO 8601 (e.g., 2026-04-15)", 422)
  }

  const result = await scheduleBirthdayForNextYear(ctx.tenant.id, guestId, occasion, date)
  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_marketing_birthday_offer_scheduled",
    properties: {
      guestId,
      occasion,
      date,
      sent: result.data.sent,
      scheduledJobId: result.data.scheduledJobId,
      nextRunAt: result.data.nextRunAt.toISOString(),
    },
  }).catch(() => {})

  return json(result.data, 200)
}
