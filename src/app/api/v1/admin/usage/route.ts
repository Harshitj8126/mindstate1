import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAdminUsageOverview } from "@/lib/usage-service-v2"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/admin/usage
// Owner-only. Returns the full Phase 9 usage breakdown — all four metrics
// (team_seats, connected_channels, ai_usage, broadcasts) with live counts +
// effective limits + active overrides + recent purchases + warnings + hard
// limits. Each metric's `used` field carries a `source` so the UI can show
// "Counted from N rows in [table]" and prove the number against the data.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can view usage", 403)
  }
  const overview = await getAdminUsageOverview(ctx.tenant.id)
  return json(overview)
}
