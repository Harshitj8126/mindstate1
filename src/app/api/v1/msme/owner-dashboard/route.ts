import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getOwnerDashboard } from "@/lib/msme-erp/owner-dashboard-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const date = url.searchParams.get("date") ? new Date(url.searchParams.get("date")!) : new Date()
  try {
    const dashboard = await getOwnerDashboard(ctx.tenant.id, date)
    return json(dashboard)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch owner dashboard", 422)
  }
}
