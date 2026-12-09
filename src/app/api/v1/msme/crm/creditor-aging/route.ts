import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCreditorAging } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const asOfDateParam = url.searchParams.get("asOfDate")
  const asOfDate = asOfDateParam ? new Date(asOfDateParam) : new Date()
  try {
    const aging = await getCreditorAging(ctx.tenant.id, asOfDate)
    return json(aging)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute creditor aging", 422)
  }
}
