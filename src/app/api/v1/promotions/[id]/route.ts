// Promotion detail + update + delete
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getPromotion, updatePromotion, deletePromotion } from "@/lib/promo-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const promo = await getPromotion(ctx.tenant.id, id)
  if (!promo) return errorResponse("Promotion not found", 404)
  return json({ promo })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only owner", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { const promo = await updatePromotion(ctx.tenant.id, id, body); return json({ promo }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only owner", 403)
  const { id } = await params
  try { await deletePromotion(ctx.tenant.id, id); return json({ ok: true }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
