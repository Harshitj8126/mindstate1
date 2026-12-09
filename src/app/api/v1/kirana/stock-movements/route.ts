import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getStockMovements, type StockMovementType } from "@/lib/kirana-stock-ledger"

// ─── GET /api/v1/kirana/stock-movements ───────────────────────────────────────
// Append-only inventory audit trail. Filters:
//   ?productId=&type=&from=&to=&limit=&offset=
//   type: POS_SALE | RETURN | PURCHASE | ADJUSTMENT | DAMAGE | WASTAGE | INITIAL
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const productId = params.get("productId") || undefined
  const type = params.get("type") as StockMovementType | undefined
  const fromStr = params.get("from")
  const toStr = params.get("to")
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  const from = fromStr ? new Date(fromStr) : undefined
  const to = toStr ? new Date(toStr) : undefined
  if (fromStr && (!from || isNaN(from.getTime()))) {
    return errorResponse("Invalid 'from' date", 422)
  }
  if (toStr && (!to || isNaN(to.getTime()))) {
    return errorResponse("Invalid 'to' date", 422)
  }

  const result = await getStockMovements(ctx.tenant.id, {
    productId,
    type,
    from,
    to,
    limit,
    offset,
  })

  return json({ ...result, limit, offset })
}
