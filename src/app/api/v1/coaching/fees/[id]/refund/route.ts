import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { refundFee } from "@/lib/coaching-erp/fee-extension-service"

// ─── POST /api/v1/coaching/fees/[id]/refund ────────────────────────────────
// Body: { refundAmount, refundReason, refundMode } → creates credit note.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const result = await refundFee(
      ctx.tenant.id,
      id,
      body.refundAmount,
      body.refundReason,
      body.refundMode || "upi",
    )
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to refund fee", 422)
  }
}
