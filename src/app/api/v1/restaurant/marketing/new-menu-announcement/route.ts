import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { triggerNewMenuAnnouncement } from "@/lib/restaurant-erp/marketing-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/marketing/new-menu-announcement ─────────────────
// Announce a new menu item / seasonal special to opted-in guests who have
// ordered items in the same category before. PRD §13 Trigger 6.
//
// Body: { menuItemId, segment? }
//   - menuItemId: string — the new menu item
//   - segment?: string — "all" (default) | "delivery" | "dine_in" | "takeaway"

const newMenuSchema = z.object({
  menuItemId: z.string().min(1, "menuItemId is required"),
  segment: z.string().optional().default("all"),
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
  const parsed = newMenuSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { menuItemId, segment } = parsed.data

  const result = await triggerNewMenuAnnouncement(ctx.tenant.id, menuItemId, segment)
  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_marketing_new_menu_announcement_triggered",
    properties: {
      menuItemId,
      segment,
      sent: result.data.sent,
      skipped: result.data.skipped,
      instagramStub: result.data.instagramStub,
    },
  }).catch(() => {})

  return json(result.data, 200)
}
