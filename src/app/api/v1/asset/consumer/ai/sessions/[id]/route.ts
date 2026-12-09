import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { getConsumerSessionMessages, deleteConsumerSession } from "@/lib/asset-consumer-ai"
export const runtime = "nodejs"

// ─── GET /api/v1/asset/consumer/ai/sessions/[id] ────────────────────────────
// Get a session + its messages.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const limit = Math.min(parseInt(sp.get("limit") || "50", 10) || 50, 200)
  try {
    const messages = await getConsumerSessionMessages(ctx.consumer.id, id, limit)
    if (messages.length === 0) {
      // Check if the session exists at all
      const { db } = await import("@/lib/db")
      const session = await db.assetConsumerAiSession.findFirst({ where: { id, consumerId: ctx.consumer.id }, select: { id: true } })
      if (!session) return errorResponse("Session not found", 404)
    }
    return json({ sessionId: id, messages })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get session", 500)
  }
}

// ─── DELETE /api/v1/asset/consumer/ai/sessions/[id] ─────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await deleteConsumerSession(ctx.consumer.id, id)
    return json({ ok: true })
  } catch (err: any) {
    const msg = err?.message || "Failed to delete session"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
