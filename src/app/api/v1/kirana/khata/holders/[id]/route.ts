import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getKhataHolderDetail } from "@/lib/kirana/khata-request-service"

// ─── GET /api/v1/kirana/khata/holders/[id] ────────────────────────────────────
// Owner-facing detail for a single khata holder: the customer row + the
// last 50 ledger entries + the last 12 monthly bills. Used by the
// dashboard's holder-detail drawer.
//
// Returns: KhataHolderDetail = {
//   customer: KhataHolderRow,
//   ledger: CustomerLedgerEntry[],  // last 50
//   bills: KhataBill[],             // last 12 (empty until Phase 2)
// }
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
    const detail = await getKhataHolderDetail(ctx.tenant.id, params.id)
    return json(detail)
  } catch (err: any) {
    const msg = err?.message || "Failed to fetch khata holder detail"
    if (/not found/i.test(msg)) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }
}
