import { NextRequest, NextResponse } from "next/server"
import { handleWebhook, handleCustomerOrderPaymentCaptured } from "@/lib/razorpay-service"
import { handleAddOnWebhookEvent } from "@/lib/add-on-billing-service"
import { handleAssetPromotionTopupWebhook } from "@/lib/asset-promotion-wallet-webhook"
import { db } from "@/lib/db"
import { logEvent } from "@/lib/api-helpers"
import crypto from "crypto"

// ─── POST /api/v1/billing/razorpay/webhook ─────────────────────────────────
// Razorpay webhook receiver. NO auth — the request is verified via the
// X-Razorpay-Signature header against RAZORPAY_WEBHOOK_SECRET. Handles:
//   • subscription events (subscription.charged, payment.failed, etc.) → handleWebhook
//   • add-on purchase events (payment.captured with notes.addOnPurchaseId) → handleAddOnWebhookEvent
//   • customer_order events (payment.captured with notes.purpose="customer_order") → handleCustomerOrderPaymentCaptured
//   • asset_promotion_topup events (payment.captured with notes.purpose="asset_promotion_topup") → handleAssetPromotionTopupWebhook
//
// The handler dispatches by notes.purpose in this order:
//   1. customer_order (per-tenant webhook secret — most common, has unique per-tenant verification)
//   2. asset_promotion_topup (platform-level secret — wallet topup for ASSET promotions)
//   3. add-on (platform-level secret — falls through if no addOnPurchaseId)
//   4. subscription (platform-level secret — fallback)
//
// IMPORTANT: the raw body must be read as text BEFORE any JSON parsing,
// because the HMAC signature is computed against the exact bytes Razorpay sent.
export async function POST(req: NextRequest) {
  const rawBody = await req.text()
  const signature = req.headers.get("x-razorpay-signature") || ""

  // ─── customer_order webhook (kirana/chatbot/ASSET orders) ───────────────
  // Check if this is a customer_order payment BEFORE the add-on handler.
  try {
    const parsed = JSON.parse(rawBody)
    const event = parsed.event
    const paymentEntity = parsed.payload?.payment?.entity
    const notes = paymentEntity?.notes
    if (event === "payment.captured" && notes?.purpose === "customer_order") {
      // ─── Signature verification (security) ────────────────────────────
      const tenantId = notes.tenantId
      let webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || "ms_webhook_secret_dev"
      // Try to load per-tenant webhook secret
      if (tenantId) {
        try {
          const config = await db.tenantPaymentConfig.findUnique({
            where: { tenantId },
            select: { webhookSecretEncrypted: true },
          })
          if (config?.webhookSecretEncrypted) {
            webhookSecret = Buffer.from(config.webhookSecretEncrypted, "base64").toString("utf-8")
          }
        } catch { /* fall back to global */ }
      }
      // Verify HMAC-SHA256 signature
      const expectedSig = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex")
      const sigValid = signature === expectedSig
      if (!sigValid && process.env.NODE_ENV === "production") {
        console.error("[razorpay/webhook] Invalid signature for customer_order payment")
        return NextResponse.json({ status: "invalid_signature" }, { status: 400 })
      }

      const result = await handleCustomerOrderPaymentCaptured(paymentEntity, notes)
      if (notes.tenantId) {
        logEvent({
          tenantId: notes.tenantId,
          eventType: "razorpay_customer_order_webhook",
          properties: {
            event,
            invoiceNumber: notes.invoiceNumber,
            success: result.success,
            error: result.error || null,
          },
        }).catch(() => {})
      }
      return NextResponse.json({
        status: result.success ? "ok" : "error",
        flow: "customer_order",
        error: result.error,
      }, { status: result.success ? 200 : 500 })
    }

    // ─── asset_promotion_topup webhook (Phase 3) ─────────────────────────
    // Wallet topup — platform-level secret (money goes to MindStack, not
    // the merchant). Idempotent: if the purchase is already "paid", just
    // return ok without re-crediting.
    if (event === "payment.captured" && notes?.purpose === "asset_promotion_topup") {
      const result = await handleAssetPromotionTopupWebhook(rawBody, signature, paymentEntity, notes)
      if (notes.tenantId) {
        logEvent({
          tenantId: notes.tenantId,
          eventType: "razorpay_asset_promotion_topup_webhook",
          properties: {
            event,
            purchaseId: notes.purchaseId,
            verified: result.verified,
            processed: result.processed,
            error: result.error || null,
          },
        }).catch(() => {})
      }
      if (!result.verified) {
        return NextResponse.json({ status: "invalid_signature", error: result.error }, { status: 400 })
      }
      return NextResponse.json({
        status: "ok",
        event,
        processed: result.processed,
        flow: "asset_promotion_topup",
      }, { status: 200 })
    }
  } catch {
    // JSON parse failed — fall through to other handlers
  }

  // Phase 11 — first try the add-on webhook handler. It looks for
  // notes.addOnPurchaseId in the payload + dispatches if present. If the
  // notes don't carry an addOnPurchaseId, it returns processed:false with
  // a "not an add-on event" message — and we fall through to the
  // subscription webhook handler.
  const addOnResult = await handleAddOnWebhookEvent(rawBody, signature)
  if (addOnResult.processed || (addOnResult.verified && addOnResult.addOnPurchaseId)) {
    // Either it was processed as an add-on event, or it was verified but
    // had an addOnPurchaseId (so it IS an add-on event, just unhandled).
    if (addOnResult.tenantId) {
      logEvent({
        tenantId: addOnResult.tenantId,
        eventType: "razorpay_addon_webhook",
        properties: {
          event: addOnResult.event,
          addOnPurchaseId: addOnResult.addOnPurchaseId,
          verified: addOnResult.verified,
          processed: addOnResult.processed,
          error: addOnResult.error || null,
        },
      }).catch(() => {})
    }
    if (!addOnResult.verified) {
      return NextResponse.json({ status: "invalid_signature", error: addOnResult.error }, { status: 400 })
    }
    return NextResponse.json({
      status: "ok",
      event: addOnResult.event,
      processed: addOnResult.processed,
      flow: "addon",
    }, { status: 200 })
  }

  // Fall through to the subscription webhook handler.
  const result = await handleWebhook(rawBody, signature)

  // Fire-and-forget analytics event so we can audit webhook flow per tenant
  if (result.tenantId) {
    logEvent({
      tenantId: result.tenantId,
      eventType: "razorpay_webhook",
      properties: {
        event: result.event,
        action: result.action,
        subscriptionId: result.subscriptionId,
        paymentId: result.paymentId,
        verified: result.verified,
        processed: result.processed,
        error: result.error || null,
      },
    }).catch(() => {})
  } else {
    // No tenant in notes — log a tenant-less webhook trace
    try {
      await db.analyticsEvent.create({
        data: {
          tenantId: "razorpay-webhook-trace",
          eventType: "razorpay_webhook_unmapped",
          properties: JSON.stringify({
            event: result.event,
            action: result.action,
            verified: result.verified,
            processed: result.processed,
            error: result.error || null,
          }),
        },
      })
    } catch {}
  }

  // Razorpay expects a 200 within 5 seconds. Always return 200 unless the
  // signature itself was wrong (in which case 400 tells Razorpay to retry).
  if (!result.verified) {
    return NextResponse.json({ status: "invalid_signature", error: result.error }, { status: 400 })
  }
  return NextResponse.json({ status: "ok", event: result.event, processed: result.processed, flow: "subscription" }, { status: 200 })
}

// Razorpay does not GET the webhook URL — but we expose a simple ping so the
// route is discoverable from the dashboard.
export async function GET() {
  return NextResponse.json({
    service: "razorpay-webhook",
    method: "POST",
    note: "Configure this URL in Razorpay Dashboard → Webhooks. Razorpay will POST signed events here. Handles both subscription + add-on purchase events.",
  })
}
