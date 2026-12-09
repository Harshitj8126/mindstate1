import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { addScheduleOverride } from "@/lib/clinic/doctor-availability-service"
export const runtime = "nodejs"

const schema = z.object({
  date: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  isAvailable: z.boolean(),
  reason: z.string().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await addScheduleOverride(ctx!.tenant.id, id, parsed.data.date, parsed.data.startTime, parsed.data.endTime, parsed.data.isAvailable, parsed.data.reason)
    return json({ schedule: result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to add override", 422)
  }
}
