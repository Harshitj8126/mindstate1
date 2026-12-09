import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { markPastAppointmentsAsNoShow } from "@/lib/clinic/booking-service"
export const runtime = "nodejs"

// Called by cron every 5 minutes.
export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  try {
    const count = await markPastAppointmentsAsNoShow(ctx!.tenant.id)
    return json({ marked: count })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark no-shows", 422)
  }
}
