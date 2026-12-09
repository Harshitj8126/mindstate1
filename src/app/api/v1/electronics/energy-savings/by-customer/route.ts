import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCalculationsForCustomer } from "@/lib/elec-erp/energy-savings-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/energy-savings/by-customer ────────────────────────
// Query: customerPhone
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const customerPhone = sp.get("customerPhone")
  if (!customerPhone) return errorResponse("customerPhone query param required", 422)
  try {
    const calcs = await getCalculationsForCustomer(ctx.tenant.id, customerPhone)
    return json({ calcs, count: calcs.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch calculations for customer", 422)
  }
}
