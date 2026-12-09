import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { getAvailableSlotsForRange } from "@/lib/clinic/slot-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const doctorId = url.searchParams.get("doctorId")
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  const serviceId = url.searchParams.get("serviceId") || undefined
  if (!doctorId || !startDate || !endDate) return errorResponse("doctorId + startDate + endDate are required", 422)
  try {
    const days = await getAvailableSlotsForRange(ctx!.tenant.id, doctorId, startDate, endDate, serviceId)
    return json({ doctorId, days })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch slots", 422)
  }
}
