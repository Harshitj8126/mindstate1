import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { sendNudge } from "@/lib/elec-erp/ext-warranty-nudge-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/ext-warranty-nudges/[id]/send ─────────────────────
// Send a single scheduled extended-warranty nudge via WhatsApp.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await sendNudge(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to send nudge", 422)
  }
}
