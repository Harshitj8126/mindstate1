// Dynamic pricing rules — list + create
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createPriceRule, listPriceRules } from "@/lib/dynamic-pricing-service"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const rules = await listPriceRules(ctx.tenant.id, { isActive: sp.get("isActive") === "true" ? true : undefined, listingId: sp.get("listingId") || undefined, ruleType: sp.get("ruleType") || undefined })
  return json({ rules })
}
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only owner", 403)
  const body = await req.json().catch(() => ({}))
  try { const rule = await createPriceRule(ctx.tenant.id, body); return json({ rule }, 201) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
