// Merchant promotions — list + create
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createPromotion, listPromotions } from "@/lib/promo-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner" && ctx.user.role !== "admin") return errorResponse("Only owner or admin", 403)
  const sp = req.nextUrl.searchParams
  const result = await listPromotions(ctx.tenant.id, {
    isActive: sp.get("isActive") === "true" ? true : sp.get("isActive") === "false" ? false : undefined,
    scope: sp.get("scope") || undefined,
    isFlashSale: sp.get("isFlashSale") === "true" ? true : undefined,
  }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only owner can create promotions", 403)
  const body = await req.json().catch(() => ({}))
  try { const promo = await createPromotion(ctx.tenant.id, body); return json({ promo }, 201) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
