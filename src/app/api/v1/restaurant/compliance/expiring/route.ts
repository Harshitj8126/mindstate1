import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  checkExpiringLicenses,
  scheduleLicenseReminders,
} from "@/lib/restaurant-erp/compliance-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/compliance/expiring ───────────────────────────
// Returns licenses expiring within the next N days (default 30).
// Query: ?daysAhead=30
//
// Also supports ?schedule=true — runs scheduleLicenseReminders first so any
// newly-added licenses get their reminder jobs created before the listing.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const daysAhead = sp.get("daysAhead") ? Number(sp.get("daysAhead")) : 30
  if (sp.get("schedule") === "true") {
    await scheduleLicenseReminders(ctx.tenant.id)
  }
  const result = await checkExpiringLicenses(ctx.tenant.id, daysAhead)
  return json(result)
}
