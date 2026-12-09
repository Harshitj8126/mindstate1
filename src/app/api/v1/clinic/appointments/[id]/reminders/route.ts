import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { scheduleReminders, getRemindersForAppointment } from "@/lib/clinic/reminder-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    const reminders = await getRemindersForAppointment(id)
    return json({ reminders })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch reminders", 422)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    const reminders = await scheduleReminders(id)
    return json({ reminders }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to schedule reminders", 422)
  }
}
