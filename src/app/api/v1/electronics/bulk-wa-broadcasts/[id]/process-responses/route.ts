import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processBroadcastResponses } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/bulk-wa-broadcasts/[id]/process-responses ──────
// MOCK: simulate 90% delivered, 60% read, 10% clicked, 2% ordered.
// revenueGenerated = orderCount × 1999. status='completed'.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await processBroadcastResponses(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process broadcast responses", 422)
  }
}
