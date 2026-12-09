import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { confirmScheduled } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/install-bookings/[id]/confirm ─────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const booking = await confirmScheduled(ctx.tenant.id, id)
    return json({ booking })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to confirm install booking", 422)
  }
}
