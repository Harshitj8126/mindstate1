import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getNightServiceHours, getNightServiceLogs, getPharmacistOnDuty } from "@/lib/pharmacy-erp/night-service-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const startDateStr = url.searchParams.get("startDate")
  const endDateStr = url.searchParams.get("endDate")
  try {
    const onDuty = await getPharmacistOnDuty(ctx.tenant.id)
    if (startDateStr && endDateStr) {
      const hours = await getNightServiceHours(ctx.tenant.id, {
        startDate: new Date(startDateStr),
        endDate: new Date(endDateStr),
      })
      return json({ hours, onDuty })
    }
    const logs = await getNightServiceLogs(ctx.tenant.id)
    return json({ logs, onDuty })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch night service data", 422)
  }
}
