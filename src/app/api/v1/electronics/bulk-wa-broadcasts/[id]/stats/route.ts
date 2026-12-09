import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBroadcastStats } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bulk-wa-broadcasts/[id]/stats ───────────────────
// Full funnel: sent, delivered, read, clicked, ordered, revenue, cost (₹0.5
// per send), roi.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const stats = await getBroadcastStats(ctx.tenant.id, id)
    return json(stats)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch broadcast stats", 422)
  }
}
