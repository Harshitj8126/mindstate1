import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getAmcByCustomerPhone } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/amc/by-customer ───────────────────────────────
// query: customerPhone
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const customerPhone = req.nextUrl.searchParams.get("customerPhone")
  if (!customerPhone) return errorResponse("Query parameter 'customerPhone' is required", 400)
  try {
    const contracts = await getAmcByCustomerPhone(ctx.tenant.id, customerPhone)
    return json({ contracts })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch AMCs by customer", 422)
  }
}
