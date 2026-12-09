import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const services = await db.clinicService.findMany({
    where: { tenantId: ctx!.tenant.id },
    select: {
      id: true, name: true, description: true, category: true,
      defaultDurationMinutes: true, defaultFee: true, isCampMode: true,
      isTelemedicine: true, dailyTokenCap: true, gstRate: true, isActive: true,
    },
    orderBy: { name: "asc" },
  })
  return json({ services })
}

const schema = z.object({
  name: z.string(),
  description: z.string().optional(),
  category: z.string().default("consultation"),
  defaultDurationMinutes: z.number().int().positive().default(15),
  defaultFee: z.number().min(0).default(0),
  requiredEquipmentIds: z.string().optional(),
  requiredRoomType: z.string().default("consultation_room"),
  requiresFormF: z.boolean().default(false),
  isCampMode: z.boolean().default(false),
  dailyTokenCap: z.number().int().min(0).default(0),
  isTelemedicine: z.boolean().default(false),
  gstRate: z.number().min(0).default(0),
  hsnCode: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const service = await db.clinicService.create({
      data: { tenantId: ctx!.tenant.id, ...parsed.data },
    })
    return json({ service }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create service", 422)
  }
}
