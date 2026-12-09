import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { updatePromotion } from "@/lib/promo-service"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try { const promo = await updatePromotion(ctx.tenant.id, id, { isActive: false }); return json({ promo }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
