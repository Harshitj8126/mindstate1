import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  deductInventoryForOrder,
  getInventoryImpactPreview,
} from "@/lib/restaurant-erp/inventory-deduction-service"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── GET /api/v1/restaurant/inventory-deduction/[orderId] ─────────────────────
// Dry-run — return the inventory impact preview for the order (without
// modifying any rows). Useful for the frontend to show "This order will use:
// 2 kg rice, 0.5 L oil, etc." before checkout.
export async function GET(
  req: NextRequest,
  ctxUrl: { params: Promise<{ orderId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { orderId } = await ctxUrl.params
  const result = await getInventoryImpactPreview(ctx.tenant.id, orderId)
  if (!result) return errorResponse("Order not found", 404)
  return json(result, 200)
}

// ─── POST /api/v1/restaurant/inventory-deduction/[orderId] ───────────────────
// Run the actual deduction for each recipe ingredient (negative delta, reason="sale").
// Normally called by POS checkout — exposed here for testing + manual re-runs.
export async function POST(
  req: NextRequest,
  ctxUrl: { params: Promise<{ orderId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const { orderId } = await ctxUrl.params
  const result = await deductInventoryForOrder(ctx.tenant.id, orderId)
  if (!result) return errorResponse("Order not found", 404)
  return json(result, 200)
}
