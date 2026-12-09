import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTopCustomers } from "@/lib/elec-erp/customer-crm-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/customers/top ────────────────────────────────
// query: topN
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const topN = parseInt(req.nextUrl.searchParams.get("topN") || "20", 10) || 20
  try {
    const customers = await getTopCustomers(ctx.tenant.id, topN)
    return json({ customers })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch top customers", 422)
  }
}
