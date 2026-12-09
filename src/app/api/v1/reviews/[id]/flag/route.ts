import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { flagReview } from "@/lib/reviews-service"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { await flagReview(ctx.tenant.id, id, body.reason || "Inappropriate content"); return json({ ok: true }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
