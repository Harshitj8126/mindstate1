import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { executeFestivalBroadcast } from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/festival-broadcasts/[id]/execute ────────────────
// Execute a scheduled festival broadcast → send the WhatsApp message to every
// customer in the target segment.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await executeFestivalBroadcast(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to execute festival broadcast", 422)
  }
}
