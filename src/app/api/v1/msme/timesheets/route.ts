import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTimesheets, logTime } from "@/lib/msme-erp/timesheet-service"
export const runtime = "nodejs"

const schema = z.object({
  serviceRequestId: z.string().optional(),
  projectId: z.string().optional(),
  employeeContactId: z.string(),
  employeeName: z.string(),
  date: z.coerce.date(),
  startTime: z.coerce.date(),
  endTime: z.coerce.date().optional(),
  durationMinutes: z.number().optional(),
  activityDescription: z.string().optional(),
  billable: z.boolean().optional(),
  billingRatePerHour: z.number().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const serviceRequestId = url.searchParams.get("serviceRequestId"); if (serviceRequestId) filter.serviceRequestId = serviceRequestId
  const projectId = url.searchParams.get("projectId"); if (projectId) filter.projectId = projectId
  const employeeContactId = url.searchParams.get("employeeContactId"); if (employeeContactId) filter.employeeContactId = employeeContactId
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (startDate) filter.startDate = new Date(startDate)
  if (endDate) filter.endDate = new Date(endDate)
  const billable = url.searchParams.get("billable")
  if (billable === "true") filter.billable = true
  else if (billable === "false") filter.billable = false
  const billed = url.searchParams.get("billed")
  if (billed === "true") filter.billed = true
  else if (billed === "false") filter.billed = false
  try {
    const timesheets = await getTimesheets(ctx.tenant.id, filter)
    return json({ timesheets })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list timesheets", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const timesheet = await logTime(ctx.tenant.id, parsed.data as any)
    return json({ timesheet }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to log time", 422)
  }
}
