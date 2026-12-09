// GET /api/v1/pharmacy/expiry-alerts
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getExpiryAlerts } from "@/lib/pharmacy-erp/inventory-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const alerts = await getExpiryAlerts(ctx.tenant.id)
  return json(alerts)
}
