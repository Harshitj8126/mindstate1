import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCertById } from "@/lib/elec-erp/bis-cert-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bis-certs/[id] ─────────────────────────────────
// Get a single BIS cert by id.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const cert = await getCertById(ctx.tenant.id, id)
    if (!cert) return errorResponse("BIS cert not found", 404)
    return json({ cert })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch BIS cert", 422)
  }
}
