import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  const appointment = await db.clinicAppointment.findFirst({
    where: { id, tenantId: ctx!.tenant.id },
    include: {
      doctor: { select: { name: true, specialization: true, regNumber: true } },
      service: { select: { name: true, isTelemedicine: true } },
      room: { select: { name: true } },
      equipment: { select: { name: true } },
    },
  })
  if (!appointment) return errorResponse("Appointment not found", 404)
  return json({ appointment })
}
