import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { redeemPoints } from "@/lib/pharmacy-erp/loyalty-service"
export const runtime = "nodejs"
const schema = z.object({ customerId: z.string(), points: z.number().int().positive() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try { const result = await redeemPoints(ctx.tenant.id, parsed.data.customerId, parsed.data.points); return json(result) }
  catch (err: any) { return errorResponse(err?.message || "Failed to redeem points", 422) }
}
