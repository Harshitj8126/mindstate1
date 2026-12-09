import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getEmployeeUtilization } from "@/lib/msme-erp/timesheet-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const employeeContactId = url.searchParams.get("employeeContactId")
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (!employeeContactId) return errorResponse("employeeContactId is required", 422)
  if (!startDate) return errorResponse("startDate is required", 422)
  if (!endDate) return errorResponse("endDate is required", 422)
  try {
    const utilization = await getEmployeeUtilization(
      ctx.tenant.id, employeeContactId, new Date(startDate), new Date(endDate),
    )
    return json({ utilization })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch employee utilization", 422)
  }
}
