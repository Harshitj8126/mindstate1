import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const url = new URL(req.url)
  const specialization = url.searchParams.get("specialization") || undefined
  const doctors = await db.clinicDoctor.findMany({
    where: { tenantId: ctx!.tenant.id, ...(specialization ? { specialization } : {}) },
    select: {
      id: true, name: true, regNumber: true, regCouncil: true, specialization: true,
      qualifications: true, averageConsultMinutes: true, consultationFee: true,
      offersTelemedicine: true, telemedicineFee: true, photoUrl: true,
      languagesSpoken: true, dailyPatientCap: true, isActive: true,
    },
    orderBy: { name: "asc" },
  })
  return json({ doctors })
}

const createSchema = z.object({
  name: z.string(),
  regNumber: z.string(),
  regCouncil: z.string(),
  specialization: z.string(),
  qualifications: z.string().optional(),
  averageConsultMinutes: z.number().int().positive().default(15),
  consultationFee: z.number().min(0).default(0),
  offersTelemedicine: z.boolean().default(false),
  telemedicineFee: z.number().min(0).default(0),
  photoUrl: z.string().optional(),
  languagesSpoken: z.string().optional(),
  preferredRoomId: z.string().optional(),
  preferredEquipmentIds: z.string().optional(),
  dailyPatientCap: z.number().int().min(0).default(0),
  userId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const doctor = await db.clinicDoctor.create({
      data: { tenantId: ctx!.tenant.id, ...parsed.data },
    })
    return json({ doctor }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create doctor", 422)
  }
}
