// POST /api/v1/asset/promotion/wallet/topup/verify
//
// Verify a Razorpay payment + credit the wallet.
//
// Request:  { razorpayPaymentId, razorpayOrderId, razorpaySignature }
// Response: { success: true, newBalancePaise }
//
// Behavior:
//   1. Find the AssetPromotionPurchase row by razorpayOrderId. 404 if not found.
//   2. Verify the HMAC-SHA256 signature (skipped in dev mode).
//   3. If valid: flip AssetPromotionPurchase.status="paid" + set razorpayPaymentId.
//      Credit the wallet (atomic with the txn row). Return the new balance.
//   4. If invalid: flip AssetPromotionPurchase.status="failed". Return 422.
//
// Idempotent: if the purchase is already "paid", just return the current
// wallet balance without re-crediting (safe to retry).
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { validatePaymentVerification } from "razorpay/dist/utils/razorpay-utils"
import { creditWalletForTopup, getWalletBalance } from "@/lib/asset-promotion-wallet"

export const runtime = "nodejs"
export const maxDuration = 15

const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || "thisisasecret123"
const RAZORPAY_DEV_MODE = !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET

const bodySchema = z.object({
  razorpayPaymentId: z.string().min(1),
  razorpayOrderId: z.string().min(1),
  razorpaySignature: z.string().min(1),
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
  const { razorpayPaymentId, razorpayOrderId, razorpaySignature } = parsed.data

  try {
    // 1. Find the purchase row.
    const purchase = await db.assetPromotionPurchase.findFirst({
      where: { tenantId: ctx.tenant.id, razorpayOrderId },
    })
    if (!purchase) {
      return errorResponse("Purchase not found for this Razorpay order ID", 404)
    }

    // Idempotent: already paid → return current balance.
    if (purchase.status === "paid") {
      const balance = await getWalletBalance(ctx.tenant.id)
      return json({ success: true, newBalancePaise: balance, alreadyVerified: true })
    }

    // 2. Verify signature.
    let valid = true
    if (!RAZORPAY_DEV_MODE) {
      try {
        valid = validatePaymentVerification(
          { order_id: razorpayOrderId, payment_id: razorpayPaymentId },
          razorpaySignature,
          RAZORPAY_KEY_SECRET,
        )
      } catch {
        valid = false
      }
    }

    if (!valid) {
      await db.assetPromotionPurchase.update({
        where: { id: purchase.id },
        data: { status: "failed" },
      })
      return errorResponse("Payment signature verification failed", 422)
    }

    // 3. Flip purchase to paid + credit the wallet (atomic via the wallet service).
    await db.assetPromotionPurchase.update({
      where: { id: purchase.id },
      data: { status: "paid", razorpayPaymentId },
    })
    const newBalance = await creditWalletForTopup(
      ctx.tenant.id,
      purchase.amountPaise,
      razorpayOrderId,
    )

    return json({ success: true, newBalancePaise: newBalance })
  } catch (err: any) {
    console.error("[asset/promotion/wallet/topup/verify] failed:", err?.message || err)
    return errorResponse("Failed to verify payment: " + (err?.message || "unknown error"), 500)
  }
}
