import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerRegistrations } from "@/lib/elec-erp/smart-home-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/smart-home/by-customer ──────────────────────────
// Query: customerPhone
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const customerPhone = req.nextUrl.searchParams.get("customerPhone")
  if (!customerPhone) return errorResponse("customerPhone query parameter is required", 422)
  try {
    const registrations = await getCustomerRegistrations(ctx.tenant.id, customerPhone)
    return json({ registrations })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer registrations", 422)
  }
}
