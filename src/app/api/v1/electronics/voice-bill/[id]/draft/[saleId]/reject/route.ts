import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { rejectDraftSale } from "@/lib/elec-erp/voice-bill-service"
export const runtime = "nodejs"

const schema = z.object({
  reason: z.string().min(1, "reason is required").max(500),
})

// ─── POST /api/v1/electronics/voice-bill/[id]/draft/[saleId]/reject ────────────
// Reject a draft sale created by the voice bill pipeline → moves the sale
// to "rejected" with a recorded reason.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; saleId: string }> },
) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id, saleId } = await params
  void id // voiceBillId — kept for traceability; not needed for reject
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await rejectDraftSale(ctx.tenant.id, saleId, parsed.data.reason)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reject draft sale", 422)
  }
}
