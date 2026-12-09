import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { reconcileInventory } from "@/lib/kirana-stock-ledger"

// ─── GET /api/v1/kirana/stock-movements/reconcile ─────────────────────────────
// Reconcile the InventoryItem.quantityInStock against the sum of all
// StockMovement.quantityChange for each product. Returns a row per product with
// {productId, productName, ledgerQuantity, systemQuantity, discrepancy, isReconciled}.
//
// Optional `?productId=...` to reconcile a single product.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const productId = req.nextUrl.searchParams.get("productId") || undefined

  try {
    const results = await reconcileInventory(ctx.tenant.id, productId)
    const reconciledCount = results.filter((r) => r.isReconciled).length
    const discrepancyCount = results.length - reconciledCount
    return json({
      results,
      totalProducts: results.length,
      reconciledCount,
      discrepancyCount,
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to reconcile inventory", 500)
  }
}
