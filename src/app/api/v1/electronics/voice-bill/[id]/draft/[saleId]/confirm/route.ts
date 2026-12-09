import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { confirmDraftSale } from "@/lib/elec-erp/voice-bill-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/voice-bill/[id]/draft/[saleId]/confirm ──────────
// Confirm a draft sale created by the voice bill pipeline → moves the sale
// to "sold" + generates the GST invoice via gst-billing-service.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; saleId: string }> },
) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id, saleId } = await params
  void id // voiceBillId — kept in the path for traceability; not needed for confirm
  try {
    const result = await confirmDraftSale(ctx.tenant.id, saleId)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to confirm draft sale", 422)
  }
}
