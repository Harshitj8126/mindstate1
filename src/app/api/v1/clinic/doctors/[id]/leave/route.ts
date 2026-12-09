import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { blockLeave } from "@/lib/clinic/doctor-availability-service"
export const runtime = "nodejs"

const schema = z.object({
  date: z.string(),
  reason: z.string().default("personal"),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await blockLeave(ctx!.tenant.id, id, parsed.data.date, parsed.data.reason)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to block leave", 422)
  }
}
