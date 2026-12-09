import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { updatePriceRule, deletePriceRule } from "@/lib/dynamic-pricing-service"
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { const rule = await updatePriceRule(ctx.tenant.id, id, body); return json({ rule }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try { await deletePriceRule(ctx.tenant.id, id); return json({ ok: true }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
