import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { suggestParts } from "@/lib/auto-erp/diagnosis-suggest-service"
export const runtime = "nodejs"
export const maxDuration = 60
const schema = z.object({ vehicleId: z.string(), diagnosis: z.string() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid", 422)
  try { const result = await suggestParts(ctx.tenant.id, parsed.data.vehicleId, parsed.data.diagnosis); return json({ parts: result }) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
