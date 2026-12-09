import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getReminderLog } from "@/lib/msme-erp/smart-reminder-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const level = url.searchParams.get("level"); if (level) filter.level = parseInt(level, 10)
  const customerContactId = url.searchParams.get("customerContactId"); if (customerContactId) filter.customerContactId = customerContactId
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (startDate) filter.startDate = new Date(startDate)
  if (endDate) filter.endDate = new Date(endDate)
  try {
    const logs = await getReminderLog(ctx.tenant.id, filter)
    return json({ logs })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get reminder log", 422)
  }
}
