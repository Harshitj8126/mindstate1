import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getSession, listMessages, deleteSession } from "@/lib/ai-copilot-service"
export const runtime = "nodejs"

// ─── GET /api/v1/ai-copilot/sessions/[id] ────────────────────────────────────
// Get a session + its messages.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const sp = req.nextUrl.searchParams
  const limit = Math.min(parseInt(sp.get("limit") || "50", 10) || 50, 200)
  try {
    const session = await getSession(ctx.tenant.id, id)
    if (!session) return errorResponse("Session not found", 404)
    const messages = await listMessages(ctx.tenant.id, id, limit)
    return json({ session, messages })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to get session", 500)
  }
}

// ─── DELETE /api/v1/ai-copilot/sessions/[id] ─────────────────────────────────
// Delete a session + all its messages.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await deleteSession(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    const msg = err?.message || "Failed to delete session"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
