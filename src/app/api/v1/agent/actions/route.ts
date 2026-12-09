import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getRecentAgentActions } from "@/lib/agent-action-log"

// ─── GET /api/v1/agent/actions?limit=&offset=&toolName=&successOnly=&mutationOnly= ──
// List recent AI agent tool-call actions for the tenant's dashboard.
// Used by the "AI Activity" widget on the dashboard.

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)

    const params = req.nextUrl.searchParams
    const limit = Number(params.get("limit") || 20)
    const offset = Number(params.get("offset") || 0)
    const toolName = params.get("toolName") || undefined
    const successOnly = params.get("successOnly") === "true"
    const mutationOnly = params.get("mutationOnly") === "true"

    const result = await getRecentAgentActions(ctx.tenant.id, {
      limit,
      offset,
      toolName,
      successOnly,
      mutationOnly,
    })
    return json(result)
  } catch (err: any) {
    console.error("[agent/actions] GET error:", err)
    return errorResponse(err?.message || "Failed to fetch agent actions", 500)
  }
}
