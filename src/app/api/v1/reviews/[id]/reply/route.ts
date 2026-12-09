import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { replyToReview } from "@/lib/reviews-service"
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try { await replyToReview(ctx.tenant.id, id, body.reply || ""); return json({ ok: true }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
