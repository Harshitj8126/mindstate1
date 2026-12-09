import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getInstallBooking } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/install-bookings/[id] ─────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const booking = await getInstallBooking(ctx.tenant.id, id)
    if (!booking) return errorResponse("Install booking not found", 404)
    return json({ booking })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch install booking", 422)
  }
}
