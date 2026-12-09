import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { setWeeklySchedule } from "@/lib/clinic/doctor-availability-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  const schedules = await db.clinicSchedule.findMany({
    where: { tenantId: ctx!.tenant.id, doctorId: id },
    orderBy: [{ overrideDate: "asc" }, { dayOfWeek: "asc" }],
    select: {
      id: true, dayOfWeek: true, startTime: true, endTime: true,
      slotDurationMinutes: true, bufferMinutes: true,
      reserveEmergencyMinutesPerHour: true, isTelemedicine: true,
      serviceId: true, roomId: true, equipmentId: true,
      overrideDate: true, isAvailable: true,
    },
  })
  return json({ schedules })
}

const weeklySchema = z.object({
  weekly: z.array(z.object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string(),
    endTime: z.string(),
    slotDurationMinutes: z.number().int().positive(),
    bufferMinutes: z.number().int().min(0).default(0),
    isTelemedicine: z.boolean().default(false),
    serviceId: z.string().optional(),
    roomId: z.string().optional(),
    equipmentId: z.string().optional(),
    reserveEmergencyMinutesPerHour: z.number().int().min(0).default(0),
  })),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = weeklySchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const schedules = await setWeeklySchedule(ctx!.tenant.id, id, parsed.data.weekly)
    return json({ schedules }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to set weekly schedule", 422)
  }
}
