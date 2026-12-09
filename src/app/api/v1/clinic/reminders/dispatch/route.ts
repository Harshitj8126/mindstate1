import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { dispatchPendingReminders } from "@/lib/clinic/reminder-service"
export const runtime = "nodejs"

// Called by cron every minute.
export async function POST(req: NextRequest) {
  const { error } = await getClinicAuth(req); if (error) return error
  try {
    const count = await dispatchPendingReminders()
    return json({ dispatched: count })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to dispatch reminders", 422)
  }
}
