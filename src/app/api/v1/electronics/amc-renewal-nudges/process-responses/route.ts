import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processRenewalResponses } from "@/lib/elec-erp/amc-renewal-nudge-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/amc-renewal-nudges/process-responses ─────────────
// Match inbound WhatsApp replies to sent AMC renewal nudges (YES/NO).
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await processRenewalResponses(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process renewal responses", 422)
  }
}
