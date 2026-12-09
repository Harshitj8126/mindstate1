import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { rejectPurchaseReturn } from "@/lib/kirana-purchase-returns"
import { z } from "zod"

// ─── POST /api/v1/kirana/purchase-returns/[id]/reject ────────────────────────
// Body: { reason: string }
const rejectSchema = z.object({
  reason: z.string().min(1).max(1000),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const rawBody = await req.json().catch(() => ({}))
  const parsed = rejectSchema.safeParse(rawBody)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Reason is required", 422)
  }

  try {
    const record = await rejectPurchaseReturn(ctx.tenant.id, id, ctx.user.id, parsed.data.reason)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_purchase_return_rejected",
        returnId: id,
        returnCode: record.returnCode,
        reason: parsed.data.reason,
      },
    }).catch(() => {})

    return json({ purchaseReturn: record })
  } catch (err: any) {
    const msg = err?.message || "Failed to reject purchase return"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already|cannot|required/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
