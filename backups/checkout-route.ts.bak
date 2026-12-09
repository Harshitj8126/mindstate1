import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createCheckout, listCheckouts, type CheckoutInput } from "@/lib/kirana-checkout"
import { z } from "zod"

// ─── POST /api/v1/kirana/checkout ──────────────────────────────────────────────
// Create a customer bill (walk-in or ASSET order). Returns the full invoice
// including a UPI QR code (base64 data URL) for digital payment.
//
// Body (walk-in example):
// {
//   "source": "walk_in",
//   "customerName": "Ramesh Kumar",
//   "customerPhone": "9876543210",
//   "items": [
//     { "productId": "...", "name": "Wheat Flour 1kg", "quantity": 2, "unitPrice": 45, "unitOfMeasure": "pack", "gstRate": 5, "hsnCode": "1101" }
//   ],
//   "paymentMethod": "upi"
// }

const itemSchema = z.object({
  productId: z.string().min(1),
  name: z.string().min(1).max(200),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  unitOfMeasure: z.string().min(1),
  gstRate: z.number().min(0).max(100).default(0),
  hsnCode: z.string().max(20).optional(),
  discountPct: z.number().min(0).max(100).optional(),
})

const checkoutSchema = z.object({
  source: z.enum(["walk_in", "asset_order"]),
  customerName: z.string().min(1).max(200),
  customerPhone: z.string().max(20).optional(),
  customerGstin: z.string().max(15).optional(),
  customerAddress: z.string().max(500).optional(),
  customerState: z.string().max(50).optional(),
  items: z.array(itemSchema).min(1).max(200),
  billDiscountPct: z.number().min(0).max(100).optional(),
  billDiscountAmount: z.number().nonnegative().optional(),
  paymentMethod: z.enum(["cash", "upi", "card", "khaata"]),
  notes: z.string().max(500).optional(),
  assetOrderId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return errorResponse("Invalid JSON body", 400)
    }

    const parsed = checkoutSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
    }

    const result = await createCheckout(ctx.tenant.id, parsed.data as CheckoutInput)
    return json(result)
  } catch (err: any) {
    console.error("[checkout] POST error:", err)
    return errorResponse(err?.message || "Failed to create checkout", 500)
  }
}

// ─── GET /api/v1/kirana/checkout?source=walk_in|asset_order&limit=&offset= ───
// List all customer bills. Filter by source to separate walk-in bills from
// ASSET orders.

export async function GET(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)

    const params = req.nextUrl.searchParams
    const source = params.get("source") as "walk_in" | "asset_order" | undefined
    const limit = Number(params.get("limit") || 50)
    const offset = Number(params.get("offset") || 0)
    const fromStr = params.get("from")
    const toStr = params.get("to")

    let fromDate: Date | undefined
    let toDate: Date | undefined
    if (fromStr) {
      fromDate = new Date(fromStr)
      if (isNaN(fromDate.getTime())) return errorResponse("Invalid 'from' date", 422)
    }
    if (toStr) {
      toDate = new Date(toStr)
      if (isNaN(toDate.getTime())) return errorResponse("Invalid 'to' date", 422)
    }

    const result = await listCheckouts(ctx.tenant.id, {
      source,
      limit,
      offset,
      fromDate,
      toDate,
    })
    return json(result)
  } catch (err: any) {
    console.error("[checkout] GET error:", err)
    return errorResponse(err?.message || "Failed to list checkouts", 500)
  }
}
