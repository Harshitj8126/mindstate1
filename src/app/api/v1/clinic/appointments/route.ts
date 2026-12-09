import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { bookSlot } from "@/lib/clinic/booking-service"
export const runtime = "nodejs"

const schema = z.object({
  doctorId: z.string(),
  serviceId: z.string(),
  slotStartTime: z.string(),
  contactId: z.string().optional(),
  patientName: z.string(),
  patientPhone: z.string().optional(),
  patientEmail: z.string().optional(),
  patientAge: z.number().int().positive().optional(),
  patientGender: z.string().optional(),
  abhaLinkId: z.string().optional(),
  complaint: z.string().optional(),
  roomId: z.string().optional(),
  equipmentId: z.string().optional(),
  paymentMethod: z.string().optional(),
  paymentAmount: z.number().min(0).optional(),
  bookingChannelId: z.string().optional(),
  idempotencyKey: z.string(),
  channel: z.enum(["whatsapp", "instagram", "website", "asset", "manual"]).default("manual"),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await bookSlot(
      ctx!.tenant.id,
      {
        doctorId: parsed.data.doctorId,
        serviceId: parsed.data.serviceId,
        slotStartTime: new Date(parsed.data.slotStartTime),
        contactId: parsed.data.contactId,
        patientName: parsed.data.patientName,
        patientPhone: parsed.data.patientPhone,
        patientEmail: parsed.data.patientEmail,
        patientAge: parsed.data.patientAge,
        patientGender: parsed.data.patientGender,
        abhaLinkId: parsed.data.abhaLinkId,
        complaint: parsed.data.complaint,
        roomId: parsed.data.roomId,
        equipmentId: parsed.data.equipmentId,
        paymentMethod: parsed.data.paymentMethod,
        paymentAmount: parsed.data.paymentAmount,
        bookingChannelId: parsed.data.bookingChannelId,
      },
      parsed.data.channel,
      parsed.data.idempotencyKey,
    )
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create appointment", 422)
  }
}

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const date = url.searchParams.get("date")
  const doctorId = url.searchParams.get("doctorId")
  const status = url.searchParams.get("status")
  const where: any = { tenantId: ctx!.tenant.id }
  if (doctorId) where.doctorId = doctorId
  if (status) where.status = status
  if (date) {
    const d = new Date(date + "T00:00:00")
    const dEnd = new Date(date + "T23:59:59")
    where.slotStartTime = { gte: d, lte: dEnd }
  }
  const appointments = await (await import("@/lib/db")).db.clinicAppointment.findMany({
    where,
    orderBy: { slotStartTime: "asc" },
    select: {
      id: true, slotStartTime: true, slotEndTime: true, tokenNumber: true,
      patientName: true, patientPhone: true, status: true, paymentStatus: true,
      paymentAmount: true, bookingChannel: true, complaint: true,
      doctor: { select: { name: true, specialization: true } },
      service: { select: { name: true } },
      room: { select: { name: true } },
      equipment: { select: { name: true } },
    },
  })
  return json({ appointments })
}
