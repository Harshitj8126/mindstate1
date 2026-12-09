import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getSuggestedCommands } from "@/lib/ai-copilot-service"
export const runtime = "nodejs"

// ─── GET /api/v1/ai-copilot/suggestions ─────────────────────────────────────
// Get suggested commands adapted to the tenant's business type.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const suggestions = await getSuggestedCommands(ctx.tenant.id)
    return json({ suggestions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get suggestions", 500)
  }
}
