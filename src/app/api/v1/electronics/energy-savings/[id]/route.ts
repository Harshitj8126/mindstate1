import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCalculationById } from "@/lib/elec-erp/energy-savings-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/energy-savings/[id] ──────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const calc = await getCalculationById(ctx.tenant.id, id)
    if (!calc) return errorResponse("Calculation not found", 404)
    return json({ calc })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch calculation", 422)
  }
}
