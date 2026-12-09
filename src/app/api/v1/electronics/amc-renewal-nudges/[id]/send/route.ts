import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { sendRenewalNudge } from "@/lib/elec-erp/amc-renewal-nudge-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/amc-renewal-nudges/[id]/send ──────────────────────
// Send a single scheduled AMC renewal nudge via WhatsApp.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await sendRenewalNudge(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to send renewal nudge", 422)
  }
}
