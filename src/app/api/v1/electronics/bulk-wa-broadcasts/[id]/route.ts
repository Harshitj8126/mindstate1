import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBroadcastById } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bulk-wa-broadcasts/[id] ─────────────────────────
// Get a single bulk WA broadcast by id.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const broadcast = await getBroadcastById(ctx.tenant.id, id)
    if (!broadcast) return errorResponse("Bulk WA broadcast not found", 404)
    return json({ broadcast })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch bulk WA broadcast", 422)
  }
}
