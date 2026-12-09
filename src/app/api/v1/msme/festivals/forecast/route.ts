import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { computeFestivalForecast } from "@/lib/msme-erp/festival-demand-service"
export const runtime = "nodejs"

const bodySchema = z.object({
  festivalName: z.string().min(1),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = bodySchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const forecast = await computeFestivalForecast(ctx.tenant.id, parsed.data.festivalName)
    return json({ forecast }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to compute festival forecast", 422)
  }
}
