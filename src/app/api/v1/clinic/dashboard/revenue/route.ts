import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const startDate = url.searchParams.get("startDate")
  const endDate = url.searchParams.get("endDate")
  if (!startDate || !endDate) return errorResponse("startDate + endDate are required", 422)
  const start = new Date(startDate + "T00:00:00")
  const end = new Date(endDate + "T23:59:59")

  const appointments = await db.clinicAppointment.findMany({
    where: {
      tenantId: ctx!.tenant.id,
      slotStartTime: { gte: start, lte: end },
      paymentStatus: "paid",
    },
    select: {
      paymentAmount: true, doctor: { select: { name: true, specialization: true } },
      service: { select: { name: true } },
    },
  })

  const totalRevenue = appointments.reduce((sum, a) => sum + a.paymentAmount, 0)
  const byService = new Map<string, { count: number; revenue: number }>()
  for (const a of appointments) {
    const key = a.service.name
    if (!byService.has(key)) byService.set(key, { count: 0, revenue: 0 })
    const e = byService.get(key)!
    e.count++
    e.revenue += a.paymentAmount
  }
  return json({
    startDate, endDate,
    totalAppointments: appointments.length,
    totalRevenue,
    byService: Array.from(byService.entries()).map(([name, v]) => ({ service: name, ...v })),
  })
}
