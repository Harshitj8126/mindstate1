import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10)
  const start = new Date(date + "T00:00:00")
  const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000)

  const doctors = await db.clinicDoctor.findMany({
    where: { tenantId: ctx!.tenant.id, isActive: true },
    select: { id: true, name: true, specialization: true, consultationFee: true },
  })

  const perDoctor = []
  for (const doc of doctors) {
    const appointments = await db.clinicAppointment.findMany({
      where: {
        tenantId: ctx!.tenant.id,
        doctorId: doc.id,
        slotStartTime: { gte: start, lt: end },
      },
      select: { id: true, status: true, paymentStatus: true, paymentAmount: true },
    })
    const total = appointments.length
    const completed = appointments.filter((a) => a.status === "completed").length
    const revenue = appointments
      .filter((a) => a.paymentStatus === "paid")
      .reduce((sum, a) => sum + a.paymentAmount, 0)
    perDoctor.push({
      doctorId: doc.id, doctorName: doc.name, specialization: doc.specialization,
      total, completed, revenue,
    })
  }
  return json({ weekStartDate: date, perDoctor })
}
