import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { getAvailableSlots, getOnDutyDoctors } from "@/lib/clinic/slot-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const doctorId = url.searchParams.get("doctorId")
  const date = url.searchParams.get("date")
  const serviceId = url.searchParams.get("serviceId") || undefined
  if (!doctorId || !date) return errorResponse("doctorId + date are required", 422)
  try {
    const slots = await getAvailableSlots(ctx!.tenant.id, doctorId, date, serviceId)
    return json({ date, doctorId, slots })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch slots", 422)
  }
}
