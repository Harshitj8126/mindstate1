import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getUpcomingFestivals } from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/festival-broadcasts/upcoming-festivals ───────────
// Return the next ~30 days of festivals + suggested campaign messages so the
// dealer can one-click schedule a broadcast.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const festivals = await getUpcomingFestivals(ctx.tenant.id)
    return json({ festivals })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch upcoming festivals", 422)
  }
}
