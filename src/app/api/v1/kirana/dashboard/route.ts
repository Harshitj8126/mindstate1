import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getKiranaDashboard } from "@/lib/kirana-inventory"

// ─── GET /api/v1/kirana/dashboard ─────────────────────────────────────────────
// Today's POS snapshot: revenue, order count, low-stock items, total inventory
// value, recent sales + low-stock items list. Returns the dashboard object
// directly (NOT wrapped in `{dashboard: ...}`).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const dashboard = await getKiranaDashboard(ctx.tenant.id)
    return json(dashboard)
  } catch (err: any) {
    console.error("[kirana/dashboard] failed:", err)
    return errorResponse(err?.message || "Failed to fetch dashboard", 500)
  }
}
