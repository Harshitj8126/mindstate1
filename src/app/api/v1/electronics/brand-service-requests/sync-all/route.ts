import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { syncAllBrandTickets } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/brand-service-requests/sync-all ─────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const updatedCount = await syncAllBrandTickets(ctx.tenant.id)
    return json({ updated: updatedCount })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to sync brand tickets", 422)
  }
}
