import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getActiveFestivalAlerts } from "@/lib/msme-erp/festival-demand-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const alerts = await getActiveFestivalAlerts(ctx.tenant.id)
    return json({ alerts })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch active festival alerts", 422)
  }
}
