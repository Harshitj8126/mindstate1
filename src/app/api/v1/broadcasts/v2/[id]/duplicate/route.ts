import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { duplicateBroadcast } from "@/lib/broadcast-service-v2"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/broadcasts/v2/[id]/duplicate ──────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await duplicateBroadcast(ctx.tenant.id, id)
    return json({ newBroadcastId: result.newBroadcastId }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to duplicate broadcast", 500)
  }
}
