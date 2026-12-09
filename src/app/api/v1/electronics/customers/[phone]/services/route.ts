import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerServiceHistory } from "@/lib/elec-erp/customer-crm-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/customers/[phone]/services ─────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ phone: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { phone } = await params
  try {
    const services = await getCustomerServiceHistory(ctx.tenant.id, phone)
    return json({ services, total: services.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer service history", 422)
  }
}
