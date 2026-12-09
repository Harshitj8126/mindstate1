// src/lib/checkout-service.ts
//
// ASSET marketplace checkout orchestration — Phase 1B.
//
// Three flows converge here:
//
//   1. Online (upi/card/netbanking/wallet):
//        initiateCheckout() → validate cart → compute totals → create
//        MarketplaceOrder with snapshots → reserve stock → create Razorpay
//        order → return { orderId, razorpayOrderId, razorpayAmount, razorpayKey }
//        → consumer completes payment on Razorpay JS SDK → confirmPayment()
//        → verify signature → update order paymentStatus=captured +
//        orderState=confirmed → send order confirmation SMS.
//
//   2. COD:
//        initiateCheckout() → ... → create MarketplaceOrder →
//        handleCodCheckout() → generate 4-digit OTP → store hashed in
//        CodOtpVerification (5-min TTL) → send OTP via SMS → return
//        { orderId, codOtpRequired:true } → consumer submits OTP →
//        verifyCodOtp() → mark order confirmed (paymentStatus stays
//        cod_pending until delivery driver collects cash).
//
//   3. Cancel:
//        cancelOrderByConsumer() → if pre-acceptance (orderState in
//        placed/confirmed): full refund (flip paymentStatus to refunded for
//        online, cod_failed for COD) + release stock + append status
//        history. If post-acceptance: stub (Phase 2 implements the return +
//        partial-refund flow).
//
// Idempotency:
//   - The client passes a UUID idempotencyKey in initiateCheckout(). We look
//     up MarketplaceOrder.idempotencyKey @unique — if found, return the
//     existing order (the cart-idempotencyKey is also set on Cart for trace).
//   - This means a retry of the same checkout request returns the same
//     order without re-creating a Razorpay order or re-charging the consumer.
//
// Snapshots (immutable after creation):
//   - customerSnapshotJson: { name, phone, email, city, address }
//   - itemsSnapshotJson: [{ listingId, title, image, variantId, variantName,
//     quantity, unitPrice, lineTotal, hsn, gstRate, refundPolicyId,
//     refundPolicySnapshot }]
//   - deliverySnapshotJson: { mode, address, charge }
//   - refundPolicySnapshotJson: per-order snapshot (only if uniform across
//     all items — otherwise null + the per-item snapshot in itemsSnapshotJson
//     is the source of truth)

import { db } from "@/lib/db"
import {
  getCart,
  validateCartForCheckout,
  computeCartTotals,
  reserveStock,
  releaseStock,
} from "@/lib/cart-service"
import {
  createRazorpayOrder,
  verifyRazorpayPaymentSignature,
} from "@/lib/payment-service"
import {
  generateOtp,
  storeOtp,
  sendOtpSms,
  verifyOrderOtp,
} from "@/lib/cod-otp-service"
import { sendOrderConfirmationSms } from "@/lib/sms-service"
import { getPlatformRazorpayKeyId } from "@/lib/razorpay-client"

export interface InitiateCheckoutParams {
  consumerId: string
  idempotencyKey: string
  deliveryMode: string // porter_delivery|click_collect|self_delivery
  deliveryAddressJson?: string // JSON: {name, phone, line1, line2, city, state, pincode, lat, lng, instructions}
  deliveryCharge?: number // in rupees (pre-quoted by Porter / 0 for click_collect)
  paymentMethod: string // upi|card|netbanking|cod|wallet|bnpl
}

// ─── Initiate checkout (idempotent) ───────────────────────────────────────
export async function initiateCheckout(params: InitiateCheckoutParams): Promise<{
  orderId: string
  orderNumber: string
  razorpayOrderId?: string
  razorpayAmount?: number
  razorpayKey?: string
  codOtpRequired?: boolean
}> {
  // Idempotency check — return existing order if same key
  const existing = await db.marketplaceOrder.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  })
  if (existing) {
    return {
      orderId: existing.id,
      orderNumber: existing.orderNumber,
      razorpayOrderId: existing.razorpayOrderId || undefined,
      razorpayAmount: existing.grandTotalPaise,
      razorpayKey:
        existing.paymentGateway === "razorpay"
          ? getPlatformRazorpayKeyId() || undefined
          : undefined,
      codOtpRequired: existing.paymentMethod === "cod",
    }
  }

  const cart = await getCart(params.consumerId)
  if (!cart) throw new Error("No active cart")
  if (!cart.storefrontId) throw new Error("Cart has no storefront")

  // Validate
  const validation = await validateCartForCheckout(
    cart.id,
    params.deliveryMode,
    params.paymentMethod,
  )
  if (!validation.valid) {
    throw new Error(
      `Cart validation failed: ${validation.errors.join("; ")}`,
    )
  }

  // Attach delivery info to the cart
  await db.cart.update({
    where: { id: cart.id },
    data: {
      deliveryMode: params.deliveryMode,
      deliveryAddressJson: params.deliveryAddressJson || null,
      deliveryCharge: params.deliveryCharge || 0,
      idempotencyKey: params.idempotencyKey,
    },
  })

  // Compute totals (also persists to cart row)
  const totals = await computeCartTotals(cart.id)
  if (totals.grandTotalPaise <= 0) {
    throw new Error("Cart grand total must be greater than zero")
  }

  // ─── Loyalty auto-discount (Phase 5) ─────────────────────────────────────
  // If the consumer is silver/gold/platinum at this tenant, apply an automatic
  // tier discount on the subtotal. The discount is computed + recorded here so
  // the order snapshot + grandTotalPaise reflect the loyalty-adjusted price.
  // Bronze (default) → 0%, silver → 2%, gold → 5%, platinum → 10%.
  let loyaltyDiscountPaise = 0
  let loyaltyTier = "bronze"
  try {
    const { getConsumerLoyaltyTier, applyLoyaltyDiscount } = await import("./loyalty-marketplace-service")
    const tierInfo = await getConsumerLoyaltyTier(params.consumerId, cart.tenantId)
    loyaltyTier = tierInfo.tier
    if (tierInfo.tier !== "bronze") {
      const r = await applyLoyaltyDiscount(cart.id, tierInfo.tier)
      loyaltyDiscountPaise = r.discountPaise
    }
  } catch (e) {
    console.warn("[checkout] Loyalty tier computation failed:", e)
  }

  // Recompute the grand total after the loyalty discount — the discount comes
  // off the subtotal before tax + delivery + platform fee are layered on top.
  const effectiveGrandTotalPaise = Math.max(0, totals.grandTotalPaise - loyaltyDiscountPaise)

  // Generate order number (sequential per tenant per year)
  const year = new Date().getFullYear()
  const yearStart = new Date(`${year}-01-01T00:00:00Z`)
  const count = await db.marketplaceOrder.count({
    where: {
      tenantId: cart.tenantId,
      placedAt: { gte: yearStart },
    },
  })
  const orderNumber = `ORD-${year}-${String(count + 1).padStart(4, "0")}`

  // Build the customer snapshot (consumer + delivery address merge)
  const consumer = await db.assetConsumer.findUnique({
    where: { id: params.consumerId },
  })
  const customerSnapshot: any = {
    consumerId: params.consumerId,
    name: consumer?.displayName || "",
    phone: consumer?.phone || "",
    email: consumer?.email || "",
    city: consumer?.city || "",
  }
  let deliveryAddress: any = null
  if (params.deliveryAddressJson) {
    deliveryAddress = JSON.parse(params.deliveryAddressJson)
    customerSnapshot.name = deliveryAddress.name || customerSnapshot.name
    customerSnapshot.phone = deliveryAddress.phone || customerSnapshot.phone
    customerSnapshot.address = deliveryAddress
  }

  // Build the items snapshot from the cart
  const cartItems: any[] = JSON.parse(cart.items || "[]")
  const itemsSnapshot = cartItems.map((item) => ({
    listingId: item.listingId,
    title: item.title,
    image: item.image,
    variantId: item.variantId,
    variantName: item.variantName,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    hsn: item.hsn,
    gstRate: item.gstRate,
    refundPolicyId: item.refundPolicyId,
    refundPolicySnapshot: item.refundPolicySnapshot,
  }))

  // Per-order refund policy snapshot — only if uniform across items
  const policyIds = cartItems
    .map((i) => i.refundPolicyId)
    .filter(Boolean)
  let refundPolicySnapshot: any = null
  if (policyIds.length > 0 && new Set(policyIds).size === 1) {
    refundPolicySnapshot = cartItems[0].refundPolicySnapshot
  }

  // Reserve stock — flip cart to "confirmed" (inventory was reserved at add-time)
  await reserveStock(cart.id)

  // COD risk check — block high-RTO consumers from using COD (Phase 4 RTO engine)
  if (params.paymentMethod === "cod") {
    try {
      const { shouldDisableCodForConsumer, shouldRequireAdditionalVerification } = await import("./rto-service")
      const codDisabled = await shouldDisableCodForConsumer(params.consumerId)
      if (codDisabled) {
        // Release the stock we just reserved before bailing out
        try { await releaseStock(cart.id) } catch { /* ignore */ }
        throw new Error("COD is not available for this account due to high RTO risk. Please pay online.")
      }
      const needsVerification = await shouldRequireAdditionalVerification(params.consumerId)
      if (needsVerification) {
        // Flag for additional OTP verification — the COD flow already does OTP
        // so this is just a flag we can add to the order
      }
    } catch (e: any) {
      if (e?.message?.includes("COD is not available")) throw e
      console.warn("[checkout] RTO risk check failed:", e)
    }
  }

  // Create the MarketplaceOrder
  const order = await db.marketplaceOrder.create({
    data: {
      tenantId: cart.tenantId,
      storefrontId: cart.storefrontId,
      consumerId: params.consumerId,
      orderNumber,
      cartId: cart.id,
      customerSnapshotJson: JSON.stringify(customerSnapshot),
      itemsSnapshotJson: JSON.stringify(itemsSnapshot),
      deliverySnapshotJson: JSON.stringify({
        mode: params.deliveryMode,
        address: deliveryAddress,
        charge: params.deliveryCharge || 0,
      }),
      refundPolicySnapshotJson: refundPolicySnapshot
        ? JSON.stringify(refundPolicySnapshot)
        : null,
      subtotalPaise: totals.subtotalPaise,
      discountAmountPaise: loyaltyDiscountPaise,
      deliveryChargePaise: totals.deliveryChargePaise,
      platformFeePaise: totals.platformFeePaise,
      igstAmountPaise: totals.gstBreakup.igst,
      grandTotalPaise: effectiveGrandTotalPaise,
      paymentMethod: params.paymentMethod,
      paymentGateway: params.paymentMethod === "cod" ? null : "razorpay",
      paymentStatus: params.paymentMethod === "cod" ? "cod_pending" : "pending",
      idempotencyKey: params.idempotencyKey,
    },
  })

  // Append the placed status history
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "order",
      fromStatus: null,
      toStatus: "placed",
      actorType: "consumer",
      actorId: params.consumerId,
    },
  })

  // Record the loyalty discount in the order status history (audit trail)
  if (loyaltyDiscountPaise > 0) {
    await db.orderStatusHistory.create({
      data: {
        orderId: order.id,
        track: "order",
        fromStatus: "placed",
        toStatus: "placed",
        actorType: "system",
        reason: `loyalty_discount_applied:${loyaltyTier}:${loyaltyDiscountPaise}`,
      },
    })
  }

  // Increment usage for each applied promotion (Phase 3 coupon tracking)
  if (cart.appliedPromotionsJson) {
    try {
      const promos = JSON.parse(cart.appliedPromotionsJson)
      const { incrementUsage } = await import("./promo-service")
      for (const p of promos) {
        if (p.promotionId) {
          await incrementUsage(p.promotionId, params.consumerId, order.id, p.amountSavedPaise || p.discountAmountPaise || 0)
        }
      }
    } catch (e) {
      console.warn("[checkout] Coupon usage tracking failed:", e)
    }
  }

  // ─── COD: generate OTP, store, send ───────────────────────────────────
  if (params.paymentMethod === "cod") {
    await handleCodCheckout(params.consumerId, order.id)
    return { orderId: order.id, orderNumber, codOtpRequired: true }
  }

  // ─── Wallet: debit + capture (Phase 5) ───────────────────────────────────
  // The consumer's wallet is debited immediately + the order marked captured +
  // confirmed (no Razorpay order is created). The wallet debit is wrapped in
  // a try/catch — if it fails (insufficient balance, race), we roll back the
  // order by releasing the reserved stock + throwing so the consumer sees a
  // clear "insufficient wallet balance" error.
  if (params.paymentMethod === "wallet") {
    try {
      const { getWalletBalance, walletPayForOrder } = await import("./wallet-service")
      const balance = await getWalletBalance(params.consumerId)
      if (balance < effectiveGrandTotalPaise) {
        // Release the stock we reserved + cancel the order before failing.
        try { await releaseStock(cart.id) } catch { /* ignore */ }
        await db.marketplaceOrder.update({
          where: { id: order.id },
          data: {
            orderState: "cancelled_by_system",
            cancelledAt: new Date(),
            cancelReason: "insufficient_wallet_balance",
          },
        })
        throw new Error(
          `Insufficient wallet balance (₹${(balance / 100).toFixed(2)} available, need ₹${(effectiveGrandTotalPaise / 100).toFixed(2)})`,
        )
      }
      await walletPayForOrder(
        params.consumerId,
        order.id,
        effectiveGrandTotalPaise,
      )
      await db.marketplaceOrder.update({
        where: { id: order.id },
        data: {
          paymentStatus: "captured",
          paymentGateway: "wallet",
          orderState: "confirmed",
        },
      })
      await db.orderStatusHistory.create({
        data: {
          orderId: order.id,
          track: "payment",
          fromStatus: "pending",
          toStatus: "captured",
          actorType: "system",
          reason: `wallet_payment:${effectiveGrandTotalPaise}`,
        },
      })
      await db.orderStatusHistory.create({
        data: {
          orderId: order.id,
          track: "order",
          fromStatus: "placed",
          toStatus: "confirmed",
          actorType: "system",
          reason: "wallet_payment_captured",
        },
      })
      // Send the order-confirmation SMS (re-use the existing helper)
      const customerSnap = JSON.parse(order.customerSnapshotJson)
      if (customerSnap.phone) {
        try {
          await sendOrderConfirmationSms(
            customerSnap.phone,
            order.orderNumber,
            (effectiveGrandTotalPaise / 100).toFixed(2),
          )
        } catch (e) {
          console.error("[checkout-service] sendOrderConfirmationSms failed:", e)
        }
      }
      return { orderId: order.id, orderNumber }
    } catch (e: any) {
      if (e?.message?.includes("Insufficient wallet balance")) throw e
      console.error("[checkout] Wallet payment failed:", e)
      throw new Error(`Wallet payment failed: ${e?.message || String(e)}`)
    }
  }

  // ─── BNPL: eligibility check + initiate checkout (Phase 5) ──────────────
  // The BNPL flow checks eligibility + (in dev mode) auto-approves. The
  // initiateBnplCheckout helper captures the order + sets paymentMethod="bnpl".
  // If the consumer is not eligible, we release stock + cancel + throw so the
  // consumer sees a clear "BNPL not available" error.
  if (params.paymentMethod === "bnpl") {
    try {
      const { checkBnplEligibility, initiateBnplCheckout } = await import("./bnpl-service")
      const eligibility = await checkBnplEligibility(params.consumerId, effectiveGrandTotalPaise)
      if (!eligibility.eligible) {
        try { await releaseStock(cart.id) } catch { /* ignore */ }
        await db.marketplaceOrder.update({
          where: { id: order.id },
          data: {
            orderState: "cancelled_by_system",
            cancelledAt: new Date(),
            cancelReason: `bnpl_ineligible:${eligibility.reason ?? "unknown"}`,
          },
        })
        throw new Error(`BNPL not available: ${eligibility.reason ?? "ineligible"}`)
      }
      const bnpl = await initiateBnplCheckout(order.id)
      if (!bnpl.approved) {
        try { await releaseStock(cart.id) } catch { /* ignore */ }
        await db.marketplaceOrder.update({
          where: { id: order.id },
          data: {
            orderState: "cancelled_by_system",
            cancelledAt: new Date(),
            cancelReason: `bnpl_declined:${bnpl.error ?? "unknown"}`,
          },
        })
        throw new Error(`BNPL declined: ${bnpl.error ?? "lender rejected"}`)
      }
      // Order is already captured + confirmed by initiateBnplCheckout. Send
      // the order-confirmation SMS.
      const customerSnap = JSON.parse(order.customerSnapshotJson)
      if (customerSnap.phone) {
        try {
          await sendOrderConfirmationSms(
            customerSnap.phone,
            order.orderNumber,
            (effectiveGrandTotalPaise / 100).toFixed(2),
          )
        } catch (e) {
          console.error("[checkout-service] sendOrderConfirmationSms failed:", e)
        }
      }
      return { orderId: order.id, orderNumber }
    } catch (e: any) {
      if (e?.message?.includes("BNPL")) throw e
      console.error("[checkout] BNPL checkout failed:", e)
      throw new Error(`BNPL checkout failed: ${e?.message || String(e)}`)
    }
  }

  // ─── Online: create Razorpay order ──────────────────────────────────────
  const rzp = await createRazorpayOrder({
    amountPaise: effectiveGrandTotalPaise,
    receipt: orderNumber,
    notes: {
      orderId: order.id,
      consumerId: params.consumerId,
      storefrontId: cart.storefrontId,
    },
  })

  await db.marketplaceOrder.update({
    where: { id: order.id },
    data: {
      razorpayOrderId: rzp.razorpayOrderId,
      paymentStatus: "pending",
    },
  })

  return {
    orderId: order.id,
    orderNumber,
    razorpayOrderId: rzp.razorpayOrderId,
    razorpayAmount: rzp.razorpayAmount,
    razorpayKey: rzp.razorpayKey,
  }
}

// ─── Confirm payment (client-side signature verification) ─────────────────
export async function confirmPayment(params: {
  consumerId: string
  orderId: string
  razorpayPaymentId: string
  razorpaySignature: string
}): Promise<{
  ok: boolean
  orderState: string
  paymentStatus: string
  error?: string
}> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: params.orderId },
  })
  if (!order) {
    return {
      ok: false,
      orderState: "unknown",
      paymentStatus: "unknown",
      error: "Order not found",
    }
  }
  if (order.consumerId !== params.consumerId) {
    return {
      ok: false,
      orderState: order.orderState,
      paymentStatus: order.paymentStatus,
      error: "Not authorized",
    }
  }
  if (!order.razorpayOrderId) {
    return {
      ok: false,
      orderState: order.orderState,
      paymentStatus: order.paymentStatus,
      error: "Order has no Razorpay order id",
    }
  }
  if (order.paymentStatus === "captured") {
    return { ok: true, orderState: order.orderState, paymentStatus: "captured" }
  }

  const verified = verifyRazorpayPaymentSignature({
    razorpayOrderId: order.razorpayOrderId,
    razorpayPaymentId: params.razorpayPaymentId,
    razorpaySignature: params.razorpaySignature,
  })
  if (!verified) {
    await db.orderStatusHistory.create({
      data: {
        orderId: order.id,
        track: "payment",
        fromStatus: order.paymentStatus,
        toStatus: "failed",
        actorType: "system",
        reason: "Signature verification failed",
      },
    })
    return {
      ok: false,
      orderState: order.orderState,
      paymentStatus: "failed",
      error: "Invalid payment signature",
    }
  }

  // Update order — captured + confirmed
  await db.marketplaceOrder.update({
    where: { id: order.id },
    data: {
      paymentStatus: "captured",
      razorpayPaymentId: params.razorpayPaymentId,
      razorpaySignature: params.razorpaySignature,
      orderState: "confirmed",
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "payment",
      fromStatus: "pending",
      toStatus: "captured",
      actorType: "consumer",
      actorId: params.consumerId,
      metadata: JSON.stringify({ razorpayPaymentId: params.razorpayPaymentId }),
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId: order.id,
      track: "order",
      fromStatus: order.orderState,
      toStatus: "confirmed",
      actorType: "system",
      reason: "payment_captured",
    },
  })

  // Trigger fulfilment (Phase 2 fills in the actual Porter / self-delivery
  // pipeline). For Phase 1B we just send the order confirmation SMS.
  const customerSnap = JSON.parse(order.customerSnapshotJson)
  if (customerSnap.phone) {
    try {
      await sendOrderConfirmationSms(
        customerSnap.phone,
        order.orderNumber,
        (order.grandTotalPaise / 100).toFixed(2),
      )
    } catch (e) {
      console.error("[checkout-service] sendOrderConfirmationSms failed:", e)
    }
  }

  return { ok: true, orderState: "confirmed", paymentStatus: "captured" }
}

// ─── COD checkout: generate OTP, store hashed, send via SMS ────────────────
export async function handleCodCheckout(
  consumerId: string,
  orderId: string,
): Promise<void> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
  })
  if (!order) throw new Error("Order not found")
  const customerSnap = JSON.parse(order.customerSnapshotJson)
  const phone = customerSnap.phone
  if (!phone) throw new Error("No customer phone for COD OTP")

  const otp = generateOtp()
  await storeOtp(orderId, phone, otp)
  await sendOtpSms(phone, otp)

  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: { paymentStatus: "cod_pending" },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "payment",
      fromStatus: "pending",
      toStatus: "cod_pending",
      actorType: "system",
      reason: "cod_otp_generated",
    },
  })
}

// ─── Verify COD OTP — mark order confirmed if valid ───────────────────────
export async function verifyCodOtp(
  consumerId: string,
  orderId: string,
  otp: string,
): Promise<{ ok: boolean; orderState?: string; paymentStatus?: string; error?: string }> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
  })
  if (!order) return { ok: false, error: "Order not found" }
  if (order.consumerId !== consumerId) return { ok: false, error: "Not authorized" }

  const result = await verifyOrderOtp(orderId, otp)
  if (!result.verified) {
    return { ok: false, error: result.reason || "OTP verification failed" }
  }

  await db.marketplaceOrder.update({
    where: { id: orderId },
    data: {
      // paymentStatus stays cod_pending until delivery driver collects cash
      orderState: "confirmed",
    },
  })
  await db.orderStatusHistory.create({
    data: {
      orderId,
      track: "order",
      fromStatus: order.orderState,
      toStatus: "confirmed",
      actorType: "consumer",
      actorId: consumerId,
      reason: "cod_otp_verified",
    },
  })

  // Send order confirmation SMS
  const customerSnap = JSON.parse(order.customerSnapshotJson)
  if (customerSnap.phone) {
    try {
      await sendOrderConfirmationSms(
        customerSnap.phone,
        order.orderNumber,
        (order.grandTotalPaise / 100).toFixed(2),
      )
    } catch (e) {
      console.error("[checkout-service] sendOrderConfirmationSms failed:", e)
    }
  }

  return { ok: true, orderState: "confirmed", paymentStatus: "cod_pending" }
}

// ─── Consumer-initiated cancel ─────────────────────────────────────────────
export async function cancelOrderByConsumer(
  consumerId: string,
  orderId: string,
  reason: string,
): Promise<{
  ok: boolean
  refund?: "full" | "partial" | "pending" | "none"
  orderState?: string
  error?: string
}> {
  const order = await db.marketplaceOrder.findUnique({
    where: { id: orderId },
  })
  if (!order) throw new Error("Order not found")
  if (order.consumerId !== consumerId) throw new Error("Not authorized")

  const preAcceptanceStates = ["placed", "confirmed"]
  if (preAcceptanceStates.includes(order.orderState)) {
    // Full refund — flip orderState to cancelled_by_customer + release stock.
    // Phase 2 will call Razorpay refunds API here; Phase 1B just records the
    // intent (paymentStatus flips to refunded for online, cod_failed for COD).
    const newPaymentStatus =
      order.paymentMethod === "cod"
        ? "cod_failed"
        : order.paymentStatus === "captured"
          ? "refunded"
          : order.paymentStatus // pending/failed stays as-is

    await db.marketplaceOrder.update({
      where: { id: orderId },
      data: {
        orderState: "cancelled_by_customer",
        paymentStatus: newPaymentStatus,
        cancelledAt: new Date(),
        cancelReason: reason,
      },
    })
    if (order.cartId) {
      try {
        await releaseStock(order.cartId)
      } catch (e) {
        console.error("[checkout-service] releaseStock failed:", e)
      }
    }
    await db.orderStatusHistory.create({
      data: {
        orderId,
        track: "order",
        fromStatus: order.orderState,
        toStatus: "cancelled_by_customer",
        actorType: "consumer",
        actorId: consumerId,
        reason,
      },
    })
    if (order.paymentStatus === "captured") {
      await db.orderStatusHistory.create({
        data: {
          orderId,
          track: "payment",
          fromStatus: "captured",
          toStatus: "refunded",
          actorType: "system",
          reason: "full_refund_pre_acceptance",
        },
      })
    }
    return {
      ok: true,
      refund: order.paymentStatus === "captured" ? "full" : "none",
      orderState: "cancelled_by_customer",
    }
  }

  // Post-acceptance — Phase 2 implements the return/refund workflow
  return {
    ok: false,
    refund: "pending",
    orderState: order.orderState,
    error:
      "Order already accepted — please use the return/refund flow (Phase 2)",
  }
}
