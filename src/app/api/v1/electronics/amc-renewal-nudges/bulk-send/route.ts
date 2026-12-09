import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { bulkSendDueRenewalNudges } from "@/lib/elec-erp/amc-renewal-nudge-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/amc-renewal-nudges/bulk-send ───────────────────────
// Send all scheduled AMC renewal nudges whose scheduledAt is in the past.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await bulkSendDueRenewalNudges(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to bulk-send renewal nudges", 422)
  }
}
