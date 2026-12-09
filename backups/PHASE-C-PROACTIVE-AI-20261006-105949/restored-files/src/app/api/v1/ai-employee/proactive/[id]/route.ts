import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getProactiveAction } from "@/lib/ai-employee-proactive-service"
export const runtime = "nodejs"

// ─── GET /api/v1/ai-employee/proactive/[id] ────────────────────────────────
// Get details of a single proactive action.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const action = await getProactiveAction(ctx.tenant.id, id)
    if (!action) return errorResponse("Proactive action not found", 404)
    return json({ action })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get proactive action", 500)
  }
}
