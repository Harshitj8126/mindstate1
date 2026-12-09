import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10)
  const dayStart = new Date(date + "T00:00:00")
  const dayEnd = new Date(date + "T23:59:59")

  const appointments = await db.clinicAppointment.findMany({
    where: { tenantId: ctx!.tenant.id, slotStartTime: { gte: dayStart, lte: dayEnd } },
    select: {
      id: true, slotStartTime: true, slotEndTime: true, tokenNumber: true,
      patientName: true, patientPhone: true, status: true, paymentStatus: true,
      paymentAmount: true, complaint: true, bookingChannel: true,
      doctor: { select: { name: true, specialization: true } },
      service: { select: { name: true } },
    },
    orderBy: { slotStartTime: "asc" },
  })

  const revenue = appointments
    .filter((a) => a.paymentStatus === "paid")
    .reduce((sum, a) => sum + a.paymentAmount, 0)

  const noShows = appointments.filter((a) => a.status === "no_show").length
  const completed = appointments.filter((a) => a.status === "completed").length
  const checkedIn = appointments.filter((a) => a.status === "checked_in" || a.status === "in_consult").length

  return json({
    date,
    appointments,
    summary: {
      total: appointments.length,
      completed,
      checkedIn,
      noShows,
      revenue,
    },
  })
}
