import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processNudgeResponses } from "@/lib/elec-erp/ext-warranty-nudge-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/ext-warranty-nudges/process-responses ────────────
// Match inbound WhatsApp replies to sent extended-warranty nudges (YES/NO).
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await processNudgeResponses(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process nudge responses", 422)
  }
}
