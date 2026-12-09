import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { logNightShift } from "@/lib/pharmacy-erp/night-service-service"
export const runtime = "nodejs"

const schema = z.object({
  pharmacistName: z.string(),
  pharmacistRegNumber: z.string(),
  shiftDate: z.string(),
  shiftStart: z.string(),
  shiftEnd: z.string(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await logNightShift(ctx.tenant.id, {
      pharmacistName: parsed.data.pharmacistName,
      pharmacistRegNumber: parsed.data.pharmacistRegNumber,
      shiftDate: new Date(parsed.data.shiftDate),
      shiftStart: new Date(parsed.data.shiftStart),
      shiftEnd: new Date(parsed.data.shiftEnd),
      notes: parsed.data.notes,
    })
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to log night shift", 422)
  }
}
