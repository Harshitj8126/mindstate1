// src/lib/r1-receptionist/order-rule.ts
//
// R1 Receptionist — Phase 3: Order Rule Engine.
//
// When a customer says "I want 2kg jeera rice and 1kg toor dal", R1:
//   1. Extracts the requested items via LLM (order-extractor.ts)
//   2. For each item, searches the catalog (searchCatalog from Phase 1B)
//   3. Resolves an AssetConsumer (consumer-resolver.ts)
//   4. Calls addItemToCart for each matched item (cart-service.ts)
//   5. Calls computeCartTotals (cart-service.ts)
//   6. Presents the cart with Confirm/Edit/Cancel buttons
//   7. Customer confirms → R1 asks for payment method (UPI / COD)
//   8. UPI → initiateCheckout + generateUPILink → send link via WhatsApp
//   9. COD → initiateCheckout → sendOtpViaWhatsApp → customer replies OTP
//      → verifyOtpFromWhatsAppReply → confirm
//  10. Order status lookup → looks up the customer's most recent order
//
// This is a deterministic multi-turn flow — LLM used ONCE in extractRequestedItems.
//
// Adaptations from the prompt:
//   - initiateCheckout takes { consumerId, idempotencyKey, deliveryMode,
//     paymentMethod, deliveryAddressJson?, deliveryCharge? } — no cartId.
//     It reads the consumer's active cart internally.
//   - handleCodCheckout returns void — judge by absence of throw.
//   - cod-otp-whatsapp uses storeOtp(orderId, phone, otp) + verifyOrderOtp(
//     orderId, otp) from cod-otp-service.ts (different signature from the prompt).
//   - AssetConsumer.firebaseUid is required — consumer-resolver.ts generates it.

import { db } from "@/lib/db"
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service"
import {
  createCart,
  getCart,
  addItemToCart,
  computeCartTotals,
  clearCart,
  type CartTotals,
} from "@/lib/cart-service"
import { initiateCheckout } from "@/lib/checkout-service"
import { generateUPILink, formatINR } from "@/lib/kirana-upi"
import { searchCatalog, type CatalogMatch } from "./catalog-rag"
import { resolveConsumer } from "./consumer-resolver"
import { extractRequestedItems, type RequestedItem } from "./order-extractor"
import { createEscalation } from "./escalation-service"
import { sendOtpViaWhatsApp, verifyOtpFromWhatsAppReply } from "./cod-otp-whatsapp"
import { supportsOrdering } from "./vertical-configs"
import type {
  ConversationContext,
  HandlerResult,
  HandleMessageParams,
  IntentDetectionResult,
} from "./types"

// ───────────────────────────────────────────────────────────────────────────
// Flow state shape (stored in ConversationState.flowData as JSON)
// ───────────────────────────────────────────────────────────────────────────
interface OrderFlowState {
  step:
    | "initiating"
    | "awaiting_product_confirmation"
    | "awaiting_cart_confirmation"
    | "awaiting_payment_method"
    | "awaiting_cod_otp"
    | "awaiting_payment"
    | "completed"
    | "cancelled"
  requestedItems?: RequestedItem[]
  matchedItems?: Array<{
    requested: RequestedItem
    listing: {
      id: string
      title: string
      price: number
      unit?: string
      inStock: boolean
      quantityInStock?: number
    } | null
  }>
  consumerId?: string
  storefrontId?: string
  cartId?: string
  cartTotals?: CartTotals
  orderId?: string
  orderNumber?: string
  paymentMethod?: "upi" | "cod" | "card" | "netbanking"
  upiLink?: string
  codOtpReference?: string
}

// ───────────────────────────────────────────────────────────────────────────
// Entry point — called from conversation-manager when intent = "order"
// ───────────────────────────────────────────────────────────────────────────

export async function handleOrder(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // Guard: only allow ordering for verticals that support it
  if (!supportsOrdering(ctx.businessType)) {
    return {
      response: `I can't place orders for ${ctx.businessName} via WhatsApp. Let me connect you with them.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    }
  }

  // If we're already in an order flow, continue it
  if (ctx.activeFlow === "order" && ctx.flowData) {
    return continueOrderFlow(ctx, params, intentResult)
  }

  // Otherwise, start a new order flow
  return initiateOrder(ctx, params, intentResult)
}

// ───────────────────────────────────────────────────────────────────────────
// Initiate the order flow
// ───────────────────────────────────────────────────────────────────────────

async function initiateOrder(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // 1. Extract the requested items (LLM call)
  const requestedItems = await extractRequestedItems(params.message)
  if (requestedItems.length === 0) {
    return {
      response: `I'd love to help you place an order, but I couldn't quite understand what you'd like. Could you list the items? E.g. "I want 2kg jeera rice and 1 liter of milk".`,
      escalated: false,
    }
  }

  // 2. Resolve the consumer (create AssetConsumer if missing)
  let consumer: any, storefrontId: string
  try {
    const resolved = await resolveConsumer({
      tenantId: ctx.tenantId,
      phone: ctx.customerPhone,
      name: ctx.customer?.name,
    })
    consumer = resolved.consumer
    storefrontId = resolved.storefrontId
  } catch (e: any) {
    // No published storefront — escalate (the owner needs to publish one)
    return {
      response: `I couldn't find an online store for ${ctx.businessName}. Let me connect you with them.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    }
  }

  // 3. For each requested item, search the catalog
  const matchedItems: OrderFlowState["matchedItems"] = []
  const ambiguousItems: Array<{ requested: RequestedItem; alternatives: CatalogMatch[] }> = []

  for (const requested of requestedItems) {
    const matches = await searchCatalog({
      tenantId: ctx.tenantId,
      query: requested.brandPreference
        ? `${requested.brandPreference} ${requested.productName}`
        : requested.productName,
      limit: 5,
    })

    if (matches.length === 0) {
      matchedItems!.push({ requested, listing: null })
    } else if (matches.length === 1 || matches[0].matchScore > 0.8) {
      // Single high-confidence match
      matchedItems!.push({
        requested,
        listing: {
          id: matches[0].listingId,
          title: matches[0].title,
          price: matches[0].price,
          unit: matches[0].unit,
          inStock: matches[0].inStock,
          quantityInStock: matches[0].quantityInStock,
        },
      })
    } else {
      // Ambiguous — multiple matches with similar confidence
      ambiguousItems.push({ requested, alternatives: matches.slice(0, 3) })
    }
  }

  // 4. Handle ambiguous items — ask the customer to disambiguate
  if (ambiguousItems.length > 0) {
    const msg = formatAmbiguityPrompt(ambiguousItems)
    await sendMessage(params.customerPhone, msg)
    const flowData: OrderFlowState = {
      step: "awaiting_product_confirmation",
      requestedItems,
      matchedItems,
      consumerId: consumer.id,
      storefrontId,
    }
    return {
      response: null,
      escalated: false,
      updatedFlow: "order",
      updatedFlowData: flowData,
    }
  }

  // 5. Build the cart (call addItemToCart for each matched item)
  const cart = await getOrCreateCart(consumer.id, storefrontId)
  const unavailableItems: RequestedItem[] = []
  let addedCount = 0
  for (const item of matchedItems!) {
    if (!item.listing || !item.listing.inStock) {
      unavailableItems.push(item.requested)
      continue
    }
    try {
      await addItemToCart(consumer.id, item.listing.id, undefined, item.requested.quantity)
      addedCount++
    } catch (e: any) {
      console.warn(`Failed to add ${item.requested.productName} to cart:`, e?.message || e)
      unavailableItems.push(item.requested)
    }
  }

  // 6. If no items were added (all out of stock), tell the customer
  if (addedCount === 0) {
    return {
      response: `I'm sorry, but none of the items you requested are currently in stock. Please try again later or contact ${ctx.businessName} directly.`,
      escalated: false,
      updatedFlow: null,
    }
  }

  // 7. Compute totals
  const totals = await computeCartTotals(cart.id)

  // 8. Present the cart for confirmation
  const cartMessage = formatCartSummary(matchedItems!, unavailableItems, totals, ctx.businessName)
  await sendRichResponse(
    params.customerPhone,
    {
      text: cartMessage.text,
      rich: [
        {
          type: "buttons",
          title: "Confirm your order",
          buttons: [
            { label: "✅ Confirm", action: `confirm_order:${cart.id}` },
            { label: "❌ Cancel", action: `cancel_order:${cart.id}` },
          ],
        },
      ],
    },
    ctx.tenantId,
  )

  return {
    response: null,
    escalated: false,
    updatedFlow: "order",
    updatedFlowData: {
      step: "awaiting_cart_confirmation",
      requestedItems,
      matchedItems,
      consumerId: consumer.id,
      storefrontId,
      cartId: cart.id,
      cartTotals: totals,
    } as OrderFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Continue an existing order flow
// ───────────────────────────────────────────────────────────────────────────

async function continueOrderFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const flowData = ctx.flowData as OrderFlowState

  // If this is an interactive reply (button press)
  if (params.isInteractiveReply && params.interactiveReplyId) {
    const replyId = params.interactiveReplyId

    if (replyId.startsWith("confirm_order:") && flowData.step === "awaiting_cart_confirmation") {
      return askForPaymentMethod(ctx, params, flowData)
    }
    if (replyId.startsWith("cancel_order:")) {
      return handleOrderCancellation(ctx, params, flowData)
    }
    if (replyId.startsWith("pay_upi:")) {
      return processUpiPayment(ctx, params, flowData)
    }
    if (replyId.startsWith("pay_cod:")) {
      return processCodPayment(ctx, params, flowData)
    }
  }

  // Free-text message during an order flow
  const lower = params.message.toLowerCase().trim()

  // COD OTP entry (the customer sends the 4-digit OTP as free text)
  if (flowData.step === "awaiting_cod_otp") {
    return verifyCodOtpAndConfirm(ctx, params, flowData, params.message)
  }

  // Cancel keywords
  if (["cancel", "stop", "exit"].some((k) => lower.includes(k))) {
    return handleOrderCancellation(ctx, params, flowData)
  }

  // Confirm keywords (free-text "yes" / "confirm")
  if (["confirm", "yes", "ok"].some((k) => lower === k) && flowData.step === "awaiting_cart_confirmation") {
    return askForPaymentMethod(ctx, params, flowData)
  }

  // Payment method keywords (free-text "upi" / "cod")
  if (flowData.step === "awaiting_payment_method") {
    if (lower.includes("upi")) return processUpiPayment(ctx, params, flowData)
    if (lower.includes("cod") || lower.includes("cash")) return processCodPayment(ctx, params, flowData)
  }

  // If in the cart/product confirmation step, re-extract (add more items)
  if (flowData.step === "awaiting_cart_confirmation" || flowData.step === "awaiting_product_confirmation") {
    return initiateOrder(ctx, params, intentResult)
  }

  // Default: re-initiate
  return initiateOrder(ctx, params, intentResult)
}

// ───────────────────────────────────────────────────────────────────────────
// Payment method selection
// ───────────────────────────────────────────────────────────────────────────

async function askForPaymentMethod(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState,
): Promise<HandlerResult> {
  const totalRupees = flowData.cartTotals!.grandTotalPaise / 100
  await sendRichResponse(
    params.customerPhone,
    {
      text: `Order total: ${formatINR(totalRupees)}\n\nHow would you like to pay?`,
      rich: [
        {
          type: "buttons",
          title: "Payment method",
          buttons: [
            { label: "UPI", action: `pay_upi:${flowData.cartId}` },
            { label: "Cash on Delivery", action: `pay_cod:${flowData.cartId}` },
          ],
        },
      ],
    },
    ctx.tenantId,
  )
  return {
    response: null,
    escalated: false,
    updatedFlow: "order",
    updatedFlowData: { ...flowData, step: "awaiting_payment_method" },
  }
}

// ───────────────────────────────────────────────────────────────────────────
// UPI payment: initiate checkout + generate UPI deep link
// ───────────────────────────────────────────────────────────────────────────

async function processUpiPayment(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState,
): Promise<HandlerResult> {
  let checkoutResult: any
  try {
    checkoutResult = await initiateCheckout({
      consumerId: flowData.consumerId!,
      idempotencyKey: `r1-order-${flowData.cartId}-${Date.now()}`,
      deliveryMode: "porter_delivery",
      paymentMethod: "upi",
    })
  } catch (e: any) {
    return {
      response: `I couldn't place the order: ${String(e?.message || e).slice(0, 200)}. Please try again or call ${ctx.businessName}.`,
      escalated: false,
      updatedFlow: null,
    }
  }

  const totalRupees = flowData.cartTotals!.grandTotalPaise / 100

  // Try to get the tenant's UPI VPA for a direct UPI deep link
  const vpa = await getTenantVpa(ctx.tenantId)
  if (!vpa) {
    // No VPA configured — fall back to Razorpay checkout URL
    if (checkoutResult.razorpayOrderId) {
      await sendMessage(
        params.customerPhone,
        `✅ Order placed! Order #${checkoutResult.orderNumber}\n\nPay here: https://checkout.razorpay.com/v1/checkout.js?order_id=${checkoutResult.razorpayOrderId}\n\nTotal: ${formatINR(totalRupees)}`,
      )
    } else {
      await sendMessage(
        params.customerPhone,
        `Order placed (Order #${checkoutResult.orderNumber}) but I couldn't generate a payment link. The shop will contact you for payment.`,
      )
    }
    return {
      response: null,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: {
        ...flowData,
        step: "awaiting_payment",
        orderId: checkoutResult.orderId,
        orderNumber: checkoutResult.orderNumber,
        paymentMethod: "upi",
      } as OrderFlowState,
    }
  }

  // Generate the UPI deep link
  const upiLink = generateUPILink({
    vpa,
    name: ctx.businessName,
    amount: totalRupees,
    description: `Order ${checkoutResult.orderNumber}`,
    transactionId: checkoutResult.orderNumber.replace(/[^a-zA-Z0-9]/g, "").slice(0, 35),
  })

  await sendMessage(
    params.customerPhone,
    `✅ Order placed! Order #${checkoutResult.orderNumber}\n\nTotal: ${formatINR(totalRupees)}\n\nPay now via UPI:\n${upiLink}\n\nOr choose Cash on Delivery by replying "COD".`,
  )

  return {
    response: null,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: {
      ...flowData,
      step: "awaiting_payment",
      orderId: checkoutResult.orderId,
      orderNumber: checkoutResult.orderNumber,
      paymentMethod: "upi",
      upiLink,
    } as OrderFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// COD payment: initiate checkout + send OTP via WhatsApp
// ───────────────────────────────────────────────────────────────────────────

async function processCodPayment(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState,
): Promise<HandlerResult> {
  let checkoutResult: any
  try {
    checkoutResult = await initiateCheckout({
      consumerId: flowData.consumerId!,
      idempotencyKey: `r1-order-cod-${flowData.cartId}-${Date.now()}`,
      deliveryMode: "porter_delivery",
      paymentMethod: "cod",
    })
  } catch (e: any) {
    return {
      response: `I couldn't place the COD order: ${String(e?.message || e).slice(0, 200)}. Please try again or call ${ctx.businessName}.`,
      escalated: false,
      updatedFlow: null,
    }
  }

  // Send the OTP via WhatsApp (NOT SMS — R1 is WhatsApp-native)
  const otpResult = await sendOtpViaWhatsApp({
    tenantId: ctx.tenantId,
    customerPhone: params.customerPhone,
    orderId: checkoutResult.orderId,
    orderNumber: checkoutResult.orderNumber,
    amount: flowData.cartTotals!.grandTotalPaise / 100,
  })

  if (!otpResult.success) {
    return {
      response: `Order placed (Order #${checkoutResult.orderNumber}) but I couldn't send the OTP. Please call ${ctx.businessName} to confirm.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: {
        ...flowData,
        step: "completed",
        orderId: checkoutResult.orderId,
        orderNumber: checkoutResult.orderNumber,
        paymentMethod: "cod",
      } as OrderFlowState,
    }
  }

  await sendMessage(
    params.customerPhone,
    `✅ Order placed! Order #${checkoutResult.orderNumber}\n\nTo confirm, please reply with the 4-digit OTP I just sent you.`,
  )

  return {
    response: null,
    escalated: false,
    updatedFlow: "order",
    updatedFlowData: {
      ...flowData,
      step: "awaiting_cod_otp",
      orderId: checkoutResult.orderId,
      orderNumber: checkoutResult.orderNumber,
      paymentMethod: "cod",
      codOtpReference: otpResult.reference,
    } as OrderFlowState,
  }
}

async function verifyCodOtpAndConfirm(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState,
  otpCode: string,
): Promise<HandlerResult> {
  const result = await verifyOtpFromWhatsAppReply({
    tenantId: ctx.tenantId,
    customerPhone: params.customerPhone,
    reference: flowData.codOtpReference!,
    otpCode: otpCode.trim(),
    orderId: flowData.orderId!,
  })

  if (!result.verified) {
    return {
      response: `That OTP didn't match. Please try again, or reply "cancel" to abort.`,
      escalated: false,
      updatedFlow: "order",
      updatedFlowData: flowData,
    }
  }

  await sendMessage(
    params.customerPhone,
    `✅ Order confirmed! Order #${flowData.orderNumber}\n\nPayment: Cash on Delivery\nTotal: ${formatINR(flowData.cartTotals!.grandTotalPaise / 100)}\n\n${ctx.businessName} has been notified. Expected delivery: 30-45 minutes.`,
  )

  return {
    response: null,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "completed" } as OrderFlowState,
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Order status lookup
// ───────────────────────────────────────────────────────────────────────────

export async function handleOrderStatusLookup(
  ctx: ConversationContext,
  _params: HandleMessageParams,
  _intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  // Find the consumer by phone
  const consumer = await db.assetConsumer.findFirst({
    where: { phone: ctx.customerPhone },
  })
  if (!consumer) {
    return {
      response: `I couldn't find any orders for you. Want to place one? Reply with what you'd like to order.`,
      escalated: false,
    }
  }

  const recentOrder = await db.marketplaceOrder.findFirst({
    where: { tenantId: ctx.tenantId, consumerId: consumer.id },
    orderBy: { placedAt: "desc" },
    select: {
      orderNumber: true,
      orderState: true,
      paymentStatus: true,
      fulfillmentStatus: true,
      placedAt: true,
      grandTotalPaise: true,
      deliveredAt: true,
      deliveryOtp: true,
    },
  })

  if (!recentOrder) {
    return {
      response: `I couldn't find any orders for you. Want to place one?`,
      escalated: false,
    }
  }

  return {
    response: formatOrderStatus(recentOrder),
    escalated: false,
  }
}

function formatOrderStatus(order: any): string {
  const placedAt = order.placedAt.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
  const totalRupees = (order.grandTotalPaise || 0) / 100
  let statusLine: string
  switch (order.orderState) {
    case "placed":
    case "confirmed":
    case "accepted":
      statusLine = "Accepted by the shop, being prepared."
      break
    case "packed":
    case "ready_for_pickup":
      statusLine = "Packed and ready for pickup."
      break
    case "out_for_delivery":
      statusLine = `Out for delivery. Expected in 30-45 min.${order.deliveryOtp ? ` Delivery OTP: ${order.deliveryOtp}` : ""}`
      break
    case "delivered":
    case "completed":
      statusLine = "Delivered. Thank you for your order!"
      break
    case "cancelled_by_customer":
    case "cancelled_by_merchant":
    case "cancelled_by_system":
      statusLine = "Cancelled."
      break
    case "returned":
      statusLine = "Returned."
      break
    case "refunded":
      statusLine = "Refunded."
      break
    default:
      statusLine = order.orderState
  }
  return `📦 Order #${order.orderNumber} (placed ${placedAt})\n\nStatus: ${statusLine}\nTotal: ₹${totalRupees.toFixed(2)}\nPayment: ${order.paymentStatus}`
}

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

async function getOrCreateCart(consumerId: string, storefrontId: string) {
  let cart = await getCart(consumerId)
  if (!cart) {
    cart = await createCart(consumerId, storefrontId)
  }
  return cart
}

async function getTenantVpa(tenantId: string): Promise<string | null> {
  // Try the chatbot config first (if it has a UPI VPA field)
  const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true } })
  if (chatbot && (chatbot as any).upiVpa) {
    return (chatbot as any).upiVpa
  }
  // Try TenantPaymentConfig (from ASSET Phase 1A)
  const paymentConfig = await (db as any).tenantPaymentConfig?.findFirst({ where: { tenantId } })
  if (paymentConfig && paymentConfig.upiVpa) {
    return paymentConfig.upiVpa
  }
  return null
}

function formatAmbiguityPrompt(
  ambiguousItems: Array<{ requested: RequestedItem; alternatives: CatalogMatch[] }>,
): string {
  const lines = ambiguousItems.map((item) => {
    const alts = item.alternatives
      .map((a, i) => `${i + 1}. ${a.title} — ₹${a.price}${a.unit ? `/${a.unit}` : ""}`)
      .join("\n")
    return `For "${item.requested.productName}" (${item.requested.quantity} ${item.requested.unit}), I found:\n${alts}\nReply with the number (e.g. "1") to pick.`
  })
  return `I want to make sure I get your order right!\n\n${lines.join("\n\n")}`
}

function formatCartSummary(
  matchedItems: NonNullable<OrderFlowState["matchedItems"]>,
  unavailableItems: RequestedItem[],
  totals: CartTotals,
  businessName: string,
): { text: string } {
  const itemLines = matchedItems
    .filter((m) => m.listing)
    .map((m) => {
      const lineTotal = m.listing!.price * m.requested.quantity
      return `${m.listing!.title} — ₹${m.listing!.price}${m.listing!.unit ? `/${m.listing!.unit}` : ""} × ${m.requested.quantity} ${m.requested.unit} = ₹${lineTotal}`
    })
  const subtotalRupees = (totals.subtotalPaise || 0) / 100
  const gstRupees = (totals.gstBreakup?.totalTax || 0) / 100
  const deliveryRupees = (totals.deliveryChargePaise || 0) / 100
  const platformFeeRupees = (totals.platformFeePaise || 0) / 100
  const totalRupees = (totals.grandTotalPaise || 0) / 100
  const unavailableLine =
    unavailableItems.length > 0
      ? `\n\n❌ Not available: ${unavailableItems.map((u) => `${u.quantity} ${u.unit} ${u.productName}`).join(", ")}`
      : ""
  return {
    text: `🛒 Your order from ${businessName}:\n\n${itemLines.join("\n")}\n\nSubtotal: ${formatINR(subtotalRupees)}\nGST: ${formatINR(gstRupees)}\nDelivery: ${formatINR(deliveryRupees)}\nPlatform fee: ${formatINR(platformFeeRupees)}\nTotal: ${formatINR(totalRupees)}${unavailableLine}\n\nReply CONFIRM to place order or CANCEL.`,
  }
}

async function handleOrderCancellation(
  ctx: ConversationContext,
  _params: HandleMessageParams,
  flowData: OrderFlowState,
): Promise<HandlerResult> {
  if (flowData.cartId && flowData.consumerId) {
    try {
      await clearCart(flowData.consumerId)
    } catch (e) {
      console.warn("Clear cart failed:", e)
    }
  }
  return {
    response: `Your order has been cancelled. Let me know if you'd like to try again.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "cancelled" } as OrderFlowState,
  }
}
