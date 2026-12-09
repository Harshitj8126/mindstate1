import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getBrandServiceRequestById } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/brand-service-requests/[id] ──────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const request = await getBrandServiceRequestById(ctx.tenant.id, id)
    if (!request) return errorResponse("Brand service request not found", 404)
    return json({ request })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch brand service request", 422)
  }
}
