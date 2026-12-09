import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getDashboardTabsForTenant } from "@/lib/msme-erp/activity-profile-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const tabs = await getDashboardTabsForTenant(ctx.tenant.id)
  return json({ tabs })
}
