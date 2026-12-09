import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkExpiry } from "@/lib/elec-erp/bis-cert-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bis-certs/expiry-check ─────────────────────────
// Certs whose certValidUntil is in the next N days (default 90) and not yet
// expired. Does NOT auto-send alerts — the dashboard decides.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const daysAheadRaw = parseInt(sp.get("daysAhead") || "90", 10)
  const daysAhead = isNaN(daysAheadRaw) ? 90 : daysAheadRaw
  try {
    const result = await checkExpiry(ctx.tenant.id, daysAhead)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check cert expiry", 422)
  }
}
