import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getExchange } from "@/lib/elec-erp/exchange-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/exchanges/[id] ────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const exchange = await getExchange(ctx.tenant.id, id)
    if (!exchange) return errorResponse("Exchange not found", 404)
    return json({ exchange })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch exchange", 422)
  }
}
