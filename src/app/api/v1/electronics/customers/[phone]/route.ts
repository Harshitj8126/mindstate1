import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerProfile } from "@/lib/elec-erp/customer-crm-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/customers/[phone] ──────────────────────────────
// getCustomerProfile
export async function GET(req: NextRequest, { params }: { params: Promise<{ phone: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { phone } = await params
  try {
    const profile = await getCustomerProfile(ctx.tenant.id, phone)
    if (!profile) return errorResponse("Customer not found", 404)
    return json({ profile })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer profile", 422)
  }
}
