import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { logTemperature } from "@/lib/pharmacy-erp/cold-chain-service"
export const runtime = "nodejs"

const schema = z.object({
  batchId: z.string().optional(),
  temperatureC: z.number(),
  loggerDeviceId: z.string().optional(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const log = await logTemperature(ctx.tenant.id, parsed.data)
    return json({ log }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to log temperature", 422)
  }
}
