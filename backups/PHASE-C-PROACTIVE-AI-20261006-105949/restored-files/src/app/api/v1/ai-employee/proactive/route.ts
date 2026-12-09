import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { listPendingProactiveActions, getProactiveAction } from "@/lib/ai-employee-proactive-service"
export const runtime = "nodejs"

// ─── GET /api/v1/ai-employee/proactive ─────────────────────────────────────
// List pending proactive actions for the tenant.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const pendingActions = await listPendingProactiveActions(ctx.tenant.id)
    return json({ pendingActions, totalPending: pendingActions.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list proactive actions", 500)
  }
}
