import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getAgentActionStats } from "@/lib/agent-action-log"

// ─── GET /api/v1/agent/stats ─────────────────────────────────────────────────
// Returns aggregated stats for the tenant's AI agent activity.
// Used by the dashboard "AI Activity" metrics cards.

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)

    const stats = await getAgentActionStats(ctx.tenant.id)
    return json(stats)
  } catch (err: any) {
    console.error("[agent/stats] GET error:", err)
    return errorResponse(err?.message || "Failed to fetch agent stats", 500)
  }
}
