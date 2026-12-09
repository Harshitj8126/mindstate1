import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { parseVoiceBooking } from "@/lib/auto-erp/voice-booking-service"
export const runtime = "nodejs"
export const maxDuration = 60
const schema = z.object({ text: z.string().min(1).max(2000) })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid", 422)
  try { const result = await parseVoiceBooking(ctx.tenant.id, parsed.data.text); return json(result) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
