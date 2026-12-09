import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getSlaBreachedRequests } from "@/lib/msme-erp/service-request-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const requests = await getSlaBreachedRequests(ctx.tenant.id)
    return json({ requests })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch SLA-breached requests", 422)
  }
}
