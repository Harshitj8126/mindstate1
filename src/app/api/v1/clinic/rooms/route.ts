import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const rooms = await db.clinicRoom.findMany({
    where: { tenantId: ctx!.tenant.id },
    select: {
      id: true, name: true, roomType: true, capacity: true,
      pcpndtRegistered: true, pcpndtRegNumber: true, isActive: true,
    },
    orderBy: { name: "asc" },
  })
  return json({ rooms })
}

const schema = z.object({
  name: z.string(),
  roomType: z.string().default("consultation_room"),
  capacity: z.number().int().positive().default(1),
  attachedEquipmentIds: z.string().optional(),
  pcpndtRegistered: z.boolean().default(false),
  pcpndtRegNumber: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const room = await db.clinicRoom.create({
      data: { tenantId: ctx!.tenant.id, ...parsed.data },
    })
    return json({ room }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create room", 422)
  }
}
