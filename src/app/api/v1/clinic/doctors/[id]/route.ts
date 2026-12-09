import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  const doctor = await db.clinicDoctor.findFirst({
    where: { id, tenantId: ctx!.tenant.id },
    include: {
      schedules: { where: { overrideDate: null }, orderBy: { dayOfWeek: "asc" } },
    },
  })
  if (!doctor) return errorResponse("Doctor not found", 404)

  // Get today's appointments.
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0)
  const todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999)
  const todaysAppointments = await db.clinicAppointment.findMany({
    where: { doctorId: id, slotStartTime: { gte: todayStart, lte: todayEnd } },
    orderBy: { slotStartTime: "asc" },
    select: {
      id: true, slotStartTime: true, slotEndTime: true, tokenNumber: true,
      patientName: true, patientPhone: true, status: true, service: { select: { name: true } },
    },
  })
  return json({ doctor, todaysAppointments })
}

const patchSchema = z.object({
  name: z.string().optional(),
  regNumber: z.string().optional(),
  regCouncil: z.string().optional(),
  specialization: z.string().optional(),
  qualifications: z.string().optional(),
  averageConsultMinutes: z.number().int().positive().optional(),
  consultationFee: z.number().min(0).optional(),
  offersTelemedicine: z.boolean().optional(),
  telemedicineFee: z.number().min(0).optional(),
  photoUrl: z.string().optional(),
  languagesSpoken: z.string().optional(),
  preferredRoomId: z.string().optional(),
  preferredEquipmentIds: z.string().optional(),
  dailyPatientCap: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const doctor = await db.clinicDoctor.update({
      where: { id },
      data: parsed.data,
    })
    return json({ doctor })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update doctor", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    await db.clinicDoctor.update({ where: { id }, data: { isActive: false } })
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete doctor", 422)
  }
}
