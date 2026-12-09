import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { sendPurchaseOrder } from "@/lib/kirana-purchase-orders"

// ─── POST /api/v1/kirana/purchase-orders/[id]/send ───────────────────────────
// Mark a draft PO as "sent" (i.e. emailed / WhatsApp'd to the supplier).
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const record = await sendPurchaseOrder(ctx.tenant.id, id)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_purchase_order_sent",
        poId: id,
        poNumber: record.poNumber,
      },
    }).catch(() => {})

    return json({ purchaseOrder: record })
  } catch (err: any) {
    const msg = err?.message || "Failed to send purchase order"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already|cannot/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
