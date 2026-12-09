import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

const schema = z.object({
  name: z.string().optional(),
  equipmentType: z.string().optional(),
  capacity: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const equipment = await db.clinicEquipment.update({ where: { id }, data: parsed.data })
    return json({ equipment })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update equipment", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    await db.clinicEquipment.update({ where: { id }, data: { isActive: false } })
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete equipment", 422)
  }
}
