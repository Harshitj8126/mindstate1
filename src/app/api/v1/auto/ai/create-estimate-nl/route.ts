import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { tool_create_estimate } from "@/lib/auto-erp/auto-ai-tools"
export const runtime = "nodejs"
export const maxDuration = 60
const schema = z.object({ vehicleId: z.string(), complaints: z.array(z.string()).optional(), items: z.array(z.object({ type: z.string(), name: z.string(), qty: z.number(), unitPrice: z.number() })).optional() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid", 422)
  try { const result = await tool_create_estimate(ctx.tenant.id, parsed.data); return json(result) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
