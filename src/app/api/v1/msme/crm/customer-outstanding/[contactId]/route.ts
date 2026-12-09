import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCustomerOutstandingSummary } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ contactId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { contactId } = await params
  try {
    const summary = await getCustomerOutstandingSummary(ctx.tenant.id, contactId)
    if (!summary) return errorResponse("No outstanding invoices for this customer", 404)
    return json(summary)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch customer outstanding", 422)
  }
}
