import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getBroadcastStats } from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/festival-broadcasts/[id] ──────────────────────────
// Broadcast detail with stats (target count, send count, delivered, ROI, etc.).
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const broadcast = await db.elecFestivalBroadcast.findFirst({
      where: { id, tenantId: ctx.tenant.id },
    })
    if (!broadcast) return errorResponse("Festival broadcast not found", 404)
    const stats = await getBroadcastStats(ctx.tenant.id, id)
    return json({ broadcast, stats })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch festival broadcast", 422)
  }
}
