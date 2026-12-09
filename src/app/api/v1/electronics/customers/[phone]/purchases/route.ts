import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerPurchaseHistory } from "@/lib/elec-erp/customer-crm-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/customers/[phone]/purchases ───────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ phone: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { phone } = await params
  try {
    const purchases = await getCustomerPurchaseHistory(ctx.tenant.id, phone)
    return json({ purchases, total: purchases.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer purchases", 422)
  }
}
