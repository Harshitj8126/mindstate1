import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const equipment = await db.clinicEquipment.findMany({
    where: { tenantId: ctx!.tenant.id },
    select: {
      id: true, name: true, equipmentType: true, capacity: true,
      defaultSlotMinutes: true, isActive: true,
    },
    orderBy: { name: "asc" },
  })
  return json({ equipment })
}

const schema = z.object({
  name: z.string(),
  equipmentType: z.string(),
  capacity: z.number().int().positive().default(1),
  defaultSlotMinutes: z.number().int().positive().default(15),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const equipment = await db.clinicEquipment.create({
      data: { tenantId: ctx!.tenant.id, ...parsed.data },
    })
    return json({ equipment }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create equipment", 422)
  }
}
