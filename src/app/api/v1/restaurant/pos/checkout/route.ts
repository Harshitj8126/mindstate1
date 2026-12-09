import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { checkout } from "@/lib/restaurant-erp/pos-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/pos/checkout ────────────────────────────────────
// Settle the bill: discount + service charge + GST + payment + invoice + inventory deduction.
//
// Returns:
//   200 — checkout succeeded, returns { order, invoice, gst, inventoryDeduction, split? }
//   422 — Sec 9(5) violation: aggregator order with restaurant-charged GST.
//   409 — Order is already paid.
const splitSchema = z.object({
  method: z.enum(["by_item", "by_seat", "even"]),
  guests: z.number().int().min(1).max(20),
  splits: z
    .array(
      z.object({
        guestIndex: z.number().int().min(0),
        amount: z.number().min(0).optional(),
        items: z.array(z.string()).optional(),
      }),
    )
    .optional(),
})

const checkoutSchema = z.object({
  orderId: z.string().min(1),
  paymentMethod: z.enum([
    "cash",
    "upi",
    "card",
    "wallet",
    "split",
    "aggregator_collect",
  ]),
  paymentRef: z.string().optional(),
  discountAmount: z.number().min(0).optional(),
  discountReason: z.string().optional(),
  serviceChargePct: z.number().min(0).max(100).optional(),
  splitBill: splitSchema.optional(),
  customerState: z.string().optional(),
  customerGstin: z.string().optional(),
  hasAlcohol: z.boolean().optional(),
  cashierId: z.string().optional(),
  invoiceNotes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant module is only available for restaurant businesses",
      403,
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = checkoutSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid input",
      422,
    )
  }

  const result = await checkout(ctx.tenant.id, parsed.data.orderId, parsed.data)
  if (!result.success) {
    // Sec 9(5) violation → 422; already-paid → 409; not found → 404.
    if (result.error.includes("already paid")) return errorResponse(result.error, 409)
    if (result.error.includes("not found")) return errorResponse(result.error, 404)
    if (result.error.includes("Sec 9(5)")) return errorResponse(result.error, 422)
    return errorResponse(result.error, 400)
  }
  return json(result.data, 200)
}
