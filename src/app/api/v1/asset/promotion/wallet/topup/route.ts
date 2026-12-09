// POST /api/v1/asset/promotion/wallet/topup
//
// Create a Razorpay order for a wallet topup.
//
// Request:  { amountPaise: number } (min 50000 = ₹500, max 10000000 = ₹1,00,000)
// Response: { orderId, amountPaise, currency, razorpayKeyId, prefill, mode }
//
// Behavior:
//   1. Validate the amount.
//   2. Create an AssetPromotionPurchase row (status="pending").
//   3. Call rp.orders.create with notes: { purpose: "asset_promotion_topup",
//      purchaseId, tenantId }.
//   4. Save the razorpayOrderId on the AssetPromotionPurchase row.
//   5. Return the order_id + the Razorpay checkout config.
//
// In DEV MODE (RAZORPAY_KEY_ID/SECRET unset), the order is simulated
// (order_dev_<base64>) + the client can call /verify with a fake signature.
//
// Uses the PLATFORM-LEVEL Razorpay keys (not per-tenant) — the money goes
// to MindStack, not the merchant. Per-tenant Razorpay is for the merchant's
// own customer orders.
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import Razorpay from "razorpay"
import { MIN_TOPUP_PAISE, MAX_TOPUP_PAISE } from "@/lib/asset-promotion-pricing"

export const runtime = "nodejs"
export const maxDuration = 15

const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || "rzp_test_1DP5mmOtH4wabH"
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "thisisasecret123"
const RAZORPAY_DEV_MODE = !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET

let razorpayInstance: Razorpay | null = null
function getRazorpay(): Razorpay {
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: RAZORPAY_KEY_ID,
      key_secret: RAZORPAY_KEY_SECRET,
    })
  }
  return razorpayInstance
}

const bodySchema = z.object({
  amountPaise: z.number().int().min(MIN_TOPUP_PAISE).max(MAX_TOPUP_PAISE),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse("Invalid JSON body", 422)
  }
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(`Invalid input: ${parsed.error.issues[0]?.message || "validation failed"}`, 422)
  }
  const { amountPaise } = parsed.data

  try {
    // 1. Create the AssetPromotionPurchase row (status="pending").
    const purchase = await db.assetPromotionPurchase.create({
      data: {
        tenantId: ctx.tenant.id,
        amountPaise,
        status: "pending",
      },
    })

    // 2. Create the Razorpay order (real or simulated).
    let orderId: string
    let mode: "live" | "dev"
    if (RAZORPAY_DEV_MODE) {
      orderId = `order_dev_${Buffer.from(`${purchase.id}`).toString("base64url")}`
      mode = "dev"
    } else {
      const order = await getRazorpay().orders.create({
        amount: amountPaise,
        currency: "INR",
        receipt: `assetpromo_${purchase.id.slice(-12)}`,
        notes: {
          purpose: "asset_promotion_topup",
          purchaseId: purchase.id,
          tenantId: ctx.tenant.id,
        },
      })
      orderId = order.id
      mode = "live"
    }

    // 3. Persist the order ID on the purchase row.
    await db.assetPromotionPurchase.update({
      where: { id: purchase.id },
      data: { razorpayOrderId: orderId },
    })

    return json({
      orderId,
      purchaseId: purchase.id,
      amountPaise,
      currency: "INR",
      razorpayKeyId: RAZORPAY_KEY_ID,
      mode,
      prefill: {
        name: ctx.user.name || ctx.tenant.name,
        email: ctx.user.email,
        contact: ctx.tenant.whatsappNumber || "",
      },
      notes: {
        purpose: "asset_promotion_topup",
        purchaseId: purchase.id,
        tenantId: ctx.tenant.id,
      },
    })
  } catch (err: any) {
    console.error("[asset/promotion/wallet/topup] failed:", err?.message || err)
    return errorResponse("Failed to create topup order: " + (err?.message || "unknown error"), 500)
  }
}
