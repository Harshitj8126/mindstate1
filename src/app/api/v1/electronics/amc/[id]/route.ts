import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAmcContract } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc/[id] ───────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const contract = await getAmcContract(ctx.tenant.id, id)
    if (!contract) return errorResponse("AMC contract not found", 404)
    return json({ contract })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch AMC contract", 422)
  }
}
