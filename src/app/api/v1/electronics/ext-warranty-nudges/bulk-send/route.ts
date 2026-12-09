import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { bulkSendDueNudges } from "@/lib/elec-erp/ext-warranty-nudge-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/ext-warranty-nudges/bulk-send ─────────────────────
// Send all scheduled extended-warranty nudges whose scheduledAt is in the past.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await bulkSendDueNudges(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to bulk-send nudges", 422)
  }
}
