import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerLoyalty } from "@/lib/elec-erp/customer-crm-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/customers/[phone]/loyalty ──────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ phone: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { phone } = await params
  try {
    const loyalty = await getCustomerLoyalty(ctx.tenant.id, phone)
    if (!loyalty) return errorResponse("Customer not found", 404)
    return json({ loyalty })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer loyalty", 422)
  }
}
