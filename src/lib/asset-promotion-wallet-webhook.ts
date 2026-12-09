// asset-promotion-wallet-webhook.ts — Razorpay webhook handler for ASSET
// promotion wallet topups.
//
// This is the async backup to the synchronous /verify endpoint (which is
// called by the client after Razorpay checkout). If the client-side verify
// fails (e.g. user closes the modal before the verify call), the webhook
// from Razorpay will still fire + credit the wallet — so the business's
// money is never lost.
//
// Idempotent: if the AssetPromotionPurchase is already "paid", just return
// processed=true without re-crediting.

import { db } from "./db"
import { creditWalletForTopup } from "./asset-promotion-wallet"
import crypto from "crypto"

const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || "ms_webhook_secret_dev"
const RAZORPAY_DEV_MODE = !process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET

export interface AssetPromotionTopupWebhookResult {
  verified: boolean
  processed: boolean
  purchaseId?: string
  tenantId?: string
  error?: string
}

/**
 * Handle a Razorpay webhook event for an ASSET promotion wallet topup.
 *
 * @param rawBody  the raw request body (for HMAC verification)
 * @param signature  the X-Razorpay-Signature header value
 * @param paymentEntity  parsed payload.payment.entity
 * @param notes  the notes object from the payment entity (contains
 *                purpose, purchaseId, tenantId)
 *
 * Verifies the HMAC-SHA256 signature against RAZORPAY_WEBHOOK_SECRET
 * (platform-level — money goes to MindStack, not the merchant), then
 * flips the AssetPromotionPurchase to "paid" + credits the wallet.
 *
 * Idempotent: if the purchase is already "paid", returns processed=true
 * without re-crediting.
 */
export async function handleAssetPromotionTopupWebhook(
  rawBody: string,
  signature: string,
  paymentEntity: any,
  notes: any,
): Promise<AssetPromotionTopupWebhookResult> {
  const purchaseId = notes?.purchaseId
  const tenantId = notes?.tenantId
  if (!purchaseId || !tenantId) {
    return { verified: false, processed: false, error: "missing purchaseId or tenantId in notes" }
  }

  // 1. Verify signature.
  let verified = true
  if (!RAZORPAY_DEV_MODE) {
    try {
      const expectedSig = crypto.createHmac("sha256", RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex")
      verified = signature === expectedSig
    } catch {
      verified = false
    }
  }
  if (!verified) {
    return { verified: false, processed: false, purchaseId, tenantId, error: "signature verification failed" }
  }

  try {
    // 2. Find the purchase row.
    const purchase = await db.assetPromotionPurchase.findUnique({
      where: { id: purchaseId },
      select: { id: true, status: true, amountPaise: true, razorpayOrderId: true },
    })
    if (!purchase) {
      return { verified, processed: false, purchaseId, tenantId, error: "purchase not found" }
    }

    // 3. Idempotent — already paid?
    if (purchase.status === "paid") {
      return { verified, processed: true, purchaseId, tenantId }
    }

    // 4. Flip to paid + credit the wallet.
    const razorpayPaymentId = paymentEntity?.id || null
    await db.assetPromotionPurchase.update({
      where: { id: purchase.id },
      data: { status: "paid", razorpayPaymentId },
    })
    await creditWalletForTopup(tenantId, purchase.amountPaise, purchase.razorpayOrderId || "")

    return { verified, processed: true, purchaseId, tenantId }
  } catch (err: any) {
    console.error("[asset-promotion-wallet-webhook] failed:", err?.message || err)
    return { verified, processed: false, purchaseId, tenantId, error: err?.message || "unknown error" }
  }
}
