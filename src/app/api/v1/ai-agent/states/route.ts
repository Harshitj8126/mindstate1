// ─── /api/v1/ai-agent/states ────────────────────────────────────────────────
// GET — list all active AI agent states for the tenant (dashboard overview).
// Returns the state rows ordered by updatedAt desc (most recently active
// first), with optional filters + pagination.

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listStates } from "@/lib/ai-agent-service"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const url = new URL(req.url)
    const limit = Math.min(Number(url.searchParams.get("limit") || "100"), 500)
    const states = await listStates(ctx.tenant.id, limit)
    return json({ states })
  } catch (e: any) {
    return errorResponse(`Failed to list AI agent states: ${e?.message || e}`, 500)
  }
}
