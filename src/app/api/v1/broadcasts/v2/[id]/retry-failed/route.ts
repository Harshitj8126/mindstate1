import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { retryFailed } from "@/lib/broadcast-service-v2"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── POST /api/v1/broadcasts/v2/[id]/retry-failed ────────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await retryFailed(ctx.tenant.id, id)
    return json({ newBroadcastId: result.newBroadcastId, retriedCount: result.retriedCount }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to retry failed recipients", 500)
  }
}
