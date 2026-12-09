import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getSegmentCustomers } from "@/lib/elec-erp/bulk-wa-broadcast-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/bulk-wa-broadcasts/segment-preview ──────────────
// Get the count + sample (first 10) phones for a target segment.
// Query: segment.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const segment = sp.get("segment")
  if (!segment) return errorResponse("segment query param required", 422)
  try {
    const result = await getSegmentCustomers(ctx.tenant.id, segment)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to preview segment", 422)
  }
}
