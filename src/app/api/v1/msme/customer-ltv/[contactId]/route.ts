import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerLtv } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ contactId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { contactId } = await params
  try {
    const ltv = await getCustomerLtv(ctx.tenant.id, contactId)
    if (!ltv) return errorResponse("LTV record not found", 404)
    return json({ ltv })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch LTV", 422)
  }
}
