// ─── /api/v1/internal-assistant/sessions/[id] ─────────────────────────────
// GET    — load a single session's full message history.
// DELETE — delete a session (tenant-isolated — the session must belong to
//          the calling user's tenant).

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getSession, deleteSession } from "@/lib/internal-assistant-service"

export const runtime = "nodejs"

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  if (!id) return errorResponse("Session id is required", 422)
  try {
    const session = await getSession(ctx.tenant.id, id)
    if (!session) return errorResponse("Session not found", 404)
    return json({ session })
  } catch (e: any) {
    return errorResponse(`Failed to load session: ${e?.message || e}`, 500)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  if (!id) return errorResponse("Session id is required", 422)
  try {
    const deleted = await deleteSession(ctx.tenant.id, id)
    if (!deleted) return errorResponse("Session not found", 404)
    return json({ ok: true })
  } catch (e: any) {
    return errorResponse(`Failed to delete session: ${e?.message || e}`, 500)
  }
}
