import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getEwasteById } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ewaste/[id] ──────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const log = await getEwasteById(ctx.tenant.id, id)
    if (!log) return errorResponse("E-waste log not found", 404)
    return json({ log })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch e-waste log", 422)
  }
}
