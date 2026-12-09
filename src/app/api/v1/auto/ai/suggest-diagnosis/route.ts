import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { suggestDiagnosis } from "@/lib/auto-erp/diagnosis-suggest-service"
export const runtime = "nodejs"
export const maxDuration = 60
const schema = z.object({ vehicleId: z.string(), complaints: z.array(z.string()) })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid", 422)
  try { const result = await suggestDiagnosis(ctx.tenant.id, parsed.data.vehicleId, parsed.data.complaints); return json({ diagnosis: result }) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
