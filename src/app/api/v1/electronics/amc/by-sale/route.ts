import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAmcBySale } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc/by-sale ────────────────────────────────────
// query: saleId
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const saleId = req.nextUrl.searchParams.get("saleId")
  if (!saleId) return errorResponse("Query parameter 'saleId' is required", 400)
  try {
    const contract = await getAmcBySale(ctx.tenant.id, saleId)
    return json({ contract })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch AMC by sale", 422)
  }
}
