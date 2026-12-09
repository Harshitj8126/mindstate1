import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { enrollLoyaltyCard, getLoyaltyCard, applyLoyaltyDiscount } from "@/lib/pharmacy-erp/loyalty-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const customerId = url.searchParams.get("customerId")
  if (!customerId) return errorResponse("customerId query parameter required", 422)
  const card = await getLoyaltyCard(ctx.tenant.id, customerId)
  return json({ card })
}
const schema = z.object({ customerId: z.string(), cardType: z.enum(["chronic", "senior_citizen", "general"]), dateOfBirth: z.string().datetime().optional() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const card = await enrollLoyaltyCard(ctx.tenant.id, parsed.data)
  return json({ card }, 201)
}
