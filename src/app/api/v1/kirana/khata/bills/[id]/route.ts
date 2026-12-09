import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getBillDetail } from "@/lib/kirana/khata-billing-service"

// ─── GET /api/v1/kirana/khata/bills/[id] ─────────────────────────────────────
// Returns the KhataBill + the CustomerLedgerEntry rows for the billing period
// (itemized purchases + payments). Used by the dashboard's bill-detail drawer.
//
// Returns: BillDetail = { ...KhataBillRow, ledger: CustomerLedgerEntry[] }
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  try {
    const detail = await getBillDetail({
      tenantId: ctx.tenant.id,
      billId: params.id,
    })
    return json(detail)
  } catch (err: any) {
    const msg = err?.message || "Failed to fetch bill detail"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
