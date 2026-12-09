import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { expireOldPoints } from "@/lib/elec-erp/loyalty-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/loyalty/expire-old ───────────────────────────────
// Expire loyalty points older than 12 months across all cards in the tenant.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const result = await expireOldPoints(ctx.tenant.id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to expire old points", 422)
  }
}
