import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

const schema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  defaultDurationMinutes: z.number().int().positive().optional(),
  defaultFee: z.number().min(0).optional(),
  isCampMode: z.boolean().optional(),
  dailyTokenCap: z.number().int().min(0).optional(),
  isTelemedicine: z.boolean().optional(),
  gstRate: z.number().min(0).optional(),
  isActive: z.boolean().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const service = await db.clinicService.update({ where: { id }, data: parsed.data })
    return json({ service })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update service", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    await db.clinicService.update({ where: { id }, data: { isActive: false } })
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete service", 422)
  }
}
