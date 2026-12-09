import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { approvePurchaseReturn } from "@/lib/kirana-purchase-returns"

// ─── POST /api/v1/kirana/purchase-returns/[id]/approve ───────────────────────
// Approve a purchase return. If disposition="restock", inventory is
// INCREMENTED for each item with an itemId + a StockMovement is logged.
// Other dispositions (quarantine / scrap / vendor_return / repair) leave
// inventory untouched.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const result = await approvePurchaseReturn(ctx.tenant.id, id, ctx.user.id)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_purchase_return_approved",
        returnId: id,
        returnCode: result.return_.returnCode,
        restockedCount: result.restockedItems.length,
      },
    }).catch(() => {})

    return json({ purchaseReturn: result.return_, restockedItems: result.restockedItems, stockMovements: result.stockMovements })
  } catch (err: any) {
    const msg = err?.message || "Failed to approve purchase return"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    if (/already approved|cannot/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
