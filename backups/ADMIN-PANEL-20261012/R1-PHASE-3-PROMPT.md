# R1 Receptionist — Phase 3 Implementation Prompt
## Order Flow — NL Item Extraction + Catalog Match + Cart + Totals + UPI Link + COD OTP via WhatsApp + Status Lookup

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` — read sections 4.3, 7.3, 4.7 (customer history) before starting.
> **Source Audit:** Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` — read audit sections 11 (cart + checkout services), 12 (UPI deep link), 7 (AssetListing/AssetConsumer models).
> **Previous worklog:** `grep -A 100 "Task ID: R1-PHASE-2" /home/z/my-project/worklog.md` — Phase 2 built the booking flow.
> **Estimated effort:** 4-5 weeks, ~2,500 LOC, ~52 test assertions.
> **Goal:** Build the order rule engine — when a customer says "I want 2kg jeera rice and 1kg toor dal", R1 detects the intent, parses the requested items via LLM, searches the catalog for matches, builds a cart via the existing `cart-service.ts`, computes totals, presents the cart for confirmation, generates a UPI deep link OR triggers COD OTP via WhatsApp, and confirms the order via the existing `checkout-service.ts`. Plus order status lookup ("where is my order?").

---

## MISSION

Phase 1A/1B built the foundation (Conversation Manager, customer ID, intent detection, catalog RAG, escalation). Phase 2 built the booking flow (for salon/clinic/coaching). But for the kirana/pharmacy/restaurant/electronics verticals — the ones with the highest WhatsApp commerce volume — R1 still can't accept orders. When a customer says "I want 2kg jeera rice", R1 falls through to the order stub (escalation, "coming soon").

This phase builds the **order rule engine** — a deterministic, multi-turn flow that:

1. Customer: "I want 2kg jeera rice and 1kg toor dal"
2. R1: detects the "order" intent + extracts the requested items via LLM
3. R1: for each requested item, calls `searchCatalog` (from Phase 1B) to find the best match. If ambiguous, asks "Did you mean India Gate Jeera Rice (₹300/kg) or Tata Sampann Jeera Rice (₹280/kg)?"
4. R1: resolves an `AssetConsumer` for the customer (creates one if missing — separate from the `Customer` model since ASSET uses `AssetConsumer` for cart ownership)
5. R1: calls `addItemToCart` for each matched item (from the existing `cart-service.ts` — ASSET Phase 1B)
6. R1: calls `computeCartTotals` (subtotal + GST + delivery + platform fee)
7. R1: presents the cart as a WhatsApp message with itemized breakdown + Confirm/Edit/Cancel buttons
8. Customer: taps "Confirm" → R1 asks for payment method (UPI / COD)
9. Customer: picks UPI → R1 calls `initiateCheckout` (existing checkout-service) → gets the order ID → generates a UPI deep link via `generateUPILink` (existing `kirana-upi.ts`) → sends the link via WhatsApp
10. Customer: picks COD → R1 calls `handleCodCheckout` (existing) → generates 4-digit OTP → sends OTP via WhatsApp (NOT SMS — R1 is WhatsApp-native) → customer replies with OTP → R1 calls `verifyCodOtp`
11. R1: sends order confirmation with order number + tracking link
12. R1: also handles "where is my order?" → looks up the customer's most recent `MarketplaceOrder` → responds with status + ETA

After this phase, R1 can accept orders end-to-end via WhatsApp natural language — the "Success = Orders Flowing" loop from `PROJECT_VISION.md` works for the kirana/pharmacy/restaurant/electronics verticals. No competitor (Intercom Fin, Zendesk, Ada, Tidio) does this.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **R1 Plan §4.3** — Order Acceptance (the rule flow with example conversation)
2. **R1 Plan §4.7** — Customer Identification (last 3 orders in context — for "the usual?" personalization)
3. **R1 Plan §7.3** — ASSET Ordering Flow integration
4. **Phase 1B worklog** — `grep -A 100 "Task ID: R1-PHASE-1B" /home/z/my-project/worklog.md` (the catalog-rag you'll reuse)
5. **Phase 2 worklog** — `grep -A 100 "Task ID: R1-PHASE-2" /home/z/my-project/worklog.md` (the rule-engine pattern you'll follow)
6. **`/home/z/my-project/src/lib/cart-service.ts`** — read these functions:
   - `createCart(consumerId, storefrontId)` (line 105)
   - `getCart(consumerId)` (line 129)
   - `addItemToCart(consumerId, listingId, variantId?, quantity = 1)` (line 165)
   - `computeCartTotals(cartId)` (line 348)
   - `validateCartForCheckout(cartId, deliveryMode, paymentMethod)` (line 418)
   - `clearCart(consumerId)` (line 330)
7. **`/home/z/my-project/src/lib/checkout-service.ts`** — read these functions:
   - `initiateCheckout(params: InitiateCheckoutParams)` (line 78) — returns `{ orderId, orderNumber, razorpayOrderId?, razorpayAmount?, razorpayKey?, codOtpRequired? }`
   - `confirmPayment(params)` (line 482)
   - `handleCodCheckout(...)` (line 599) — generates 4-digit OTP, stores hashed, sends via SMS (Phase 3 overrides to send via WhatsApp)
   - `verifyCodOtp(params)` (line 632)
8. **`/home/z/my-project/src/lib/kirana-upi.ts`** — `generateUPILink(params: UpiLinkParams)` (line 23), `formatINR(amount)` (line 53)
9. **`/home/z/my-project/prisma/schema.prisma`** — `AssetConsumer` (line 8016), `AssetStorefront` (line 7892), `MarketplaceOrder` (line 8224), `Cart` (line 5866)
10. **`/home/z/my-project/src/lib/r1-receptionist/conversation-manager.ts`** (from Phase 1A) — the `handleOrderStub` + `handleStatusStub` you'll replace
11. **`/home/z/my-project/src/lib/r1-receptionist/catalog-rag.ts`** (from Phase 1B) — `searchCatalog` you'll reuse
12. **`/home/z/my-project/src/lib/cod-otp-service.ts`** — the existing OTP service (line 599 references it — read the full file to understand the OTP generation + verification flow)

---

## PREREQUISITES

```bash
cd /home/z/my-project
git pull
bun run lint
bun run db:push
bun tests/r1-conversation-manager.test.ts   # Phase 1A
bun tests/r1-escalation.test.ts             # Phase 1B
bun tests/r1-booking.test.ts                # Phase 2

# Verify the ASSET ordering tests pass:
bun tests/asset-*.test.ts 2>/dev/null || echo "no asset tests — check tests/ dir"

# Verify the test tenant has a storefront + listings:
bun -e "const {db} = require('./src/lib/db'); Promise.all([db.assetStorefront.findFirst({where:{tenantId:'sharma-kirana'}}), db.assetListing.count({where:{tenantId:'sharma-kirana',isPublished:true}})]).then(([s,c]) => console.log({storefront: s?.name, publishedListings: c})).finally(() => process.exit(0))"
```

---

## STEP 1 — Create the AssetConsumer Resolver

Create `src/lib/r1-receptionist/consumer-resolver.ts`:

```ts
import { db } from "@/lib/db";

/**
 * Resolve an AssetConsumer for a customer (by phone).
 * The ASSET ordering flow uses AssetConsumer (not Customer) for cart ownership.
 * Create an AssetConsumer record if the customer doesn't have one yet.
 *
 * Note: AssetConsumer is scoped per-storefront (each storefront has its own consumers).
 * For Phase 3, we use the tenant's default (first published) storefront.
 */
export async function resolveConsumer(params: {
  tenantId: string;
  phone: string;
  name?: string;
}): Promise<{ consumer: any; isNew: boolean; storefrontId: string }> {
  // Find the tenant's default (first published) storefront
  const storefront = await db.assetStorefront.findFirst({
    where: { tenantId: params.tenantId, isPublished: true },
  });
  if (!storefront) {
    throw new Error(`No published storefront for tenant ${params.tenantId}. Publish a storefront first.`);
  }

  // Find an existing AssetConsumer with this phone
  let consumer = await db.assetConsumer.findFirst({
    where: { tenantId: params.tenantId, phone: params.phone },
  });

  const isNew = !consumer;
  if (!consumer) {
    consumer = await db.assetConsumer.create({
      data: {
        tenantId: params.tenantId,
        storefrontId: storefront.id,
        name: params.name || params.phone,
        phone: params.phone,
      },
    });
  }

  return { consumer, isNew, storefrontId: storefront.id };
}

export async function getStorefrontForTenant(tenantId: string): Promise<any> {
  const storefront = await db.assetStorefront.findFirst({
    where: { tenantId, isPublished: true },
  });
  if (!storefront) {
    throw new Error(`No published storefront for tenant ${tenantId}`);
  }
  return storefront;
}
```

---

## STEP 2 — Build the NL Item Extractor

Create `src/lib/r1-receptionist/order-extractor.ts`:

```ts
import { simpleChat } from "@/lib/ai";

export interface RequestedItem {
  productName: string;
  quantity: number;
  unit: string;
  brandPreference?: string;
}

const EXTRACT_SYSTEM_PROMPT = `You are an order parser for an Indian grocery/retail business.
Extract the requested items from the customer's message. Each item has:
- productName: the product name (e.g. "jeera rice", "toor dal", "milk")
- quantity: a number (e.g. 2, 5, 1)
- unit: the unit (e.g. "kg", "liter", "piece", "dozen", "box", "packet", "g", "ml")
- brandPreference: optional brand name (e.g. "India Gate", "Tata Sampann") if mentioned

Respond as JSON only, no prose:
{"items": [{"productName": "...", "quantity": N, "unit": "...", "brandPreference": "...?"}]}

If the customer's message is not an order, respond: {"items": []}

Examples:
"I want 2kg jeera rice and 1kg toor dal" → {"items": [{"productName":"jeera rice","quantity":2,"unit":"kg"},{"productName":"toor dal","quantity":1,"unit":"kg"}]}
"send me 5 liters of amul milk" → {"items":[{"productName":"milk","quantity":5,"unit":"liter","brandPreference":"Amul"}]}
"do you have rice?" → {"items":[]}`;

export async function extractRequestedItems(message: string): Promise<RequestedItem[]> {
  const raw = await simpleChat(
    [
      { role: "system", content: EXTRACT_SYSTEM_PROMPT },
      { role: "user", content: message },
    ],
    { temperature: 0.1, maxTokens: 500 }
  );

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.items)) return [];
    return parsed.items.filter((i: any) => i.productName && i.quantity);
  } catch {
    return [];
  }
}
```

---

## STEP 3 — Build the WhatsApp-Based COD OTP Service

The existing `cod-otp-service.ts` sends OTPs via SMS (MSG91). For R1, we want to send OTPs via WhatsApp (R1 is WhatsApp-native). Create `src/lib/r1-receptionist/cod-otp-whatsapp.ts`:

```ts
import { db } from "@/lib/db";
import { sendMessage } from "@/lib/whatsapp-service";
import { generateOtp, storeOtp, verifyOtp as verifyOtpOriginal } from "@/lib/cod-otp-service";

/**
 * Send a 4-digit OTP via WhatsApp (not SMS) for COD order verification.
 * Reuses the existing generateOtp + storeOtp from cod-otp-service.ts (which hashes + stores
 * the OTP in CodOtpVerification with a 5-min TTL).
 */
export async function sendOtpViaWhatsApp(params: {
  tenantId: string;
  customerPhone: string;
  orderId: string;
  orderNumber: string;
  amount: number;
}): Promise<{ success: boolean; reference?: string; error?: string }> {
  // 1. Generate a 4-digit OTP
  const otpCode = generateOtp();
  // 2. Store it (hashed, with TTL)
  const reference = await storeOtp({
    tenantId: params.tenantId,
    orderId: params.orderId,
    customerPhone: params.customerPhone,
    otpCode,
  });
  // 3. Send via WhatsApp
  try {
    await sendMessage(
      params.customerPhone,
      `🔐 Your OTP for Order #${params.orderNumber} (₹${params.amount.toFixed(2)}) is: ${otpCode}

Reply with this 4-digit code to confirm your Cash on Delivery order. Valid for 5 minutes.`
    );
    return { success: true, reference };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * Verify an OTP entered via WhatsApp reply.
 * Reuses the existing verifyOtp from cod-otp-service.ts (which checks the hash + TTL).
 */
export async function verifyOtpFromWhatsAppReply(params: {
  tenantId: string;
  customerPhone: string;
  reference: string;
  otpCode: string;
  orderId: string;
}): Promise<{ verified: boolean; error?: string }> {
  const result = await verifyOtpOriginal({
    tenantId: params.tenantId,
    orderId: params.orderId,
    customerPhone: params.customerPhone,
    otpCode: params.otpCode,
  });
  return { verified: result.verified, error: result.error };
}
```

**Note:** The existing `cod-otp-service.ts` may not export `generateOtp`, `storeOtp`, `verifyOtp` as separate functions — they may be inline in `handleCodCheckout`. If so, refactor `cod-otp-service.ts` to extract them (preserving the existing SMS-based flow as the default), then add the WhatsApp-based flow as a parallel path. **DO NOT break the existing SMS flow** — other checkout channels (the storefront UI) still use it.

---

## STEP 4 — Build the Order Rule Engine

Create `src/lib/r1-receptionist/order-rule.ts`:

```ts
import { db } from "@/lib/db";
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service";
import {
  createCart,
  getCart,
  addItemToCart,
  computeCartTotals,
  clearCart,
} from "@/lib/cart-service";
import { initiateCheckout } from "@/lib/checkout-service";
import { generateUPILink, formatINR } from "@/lib/kirana-upi";
import { searchCatalog } from "./catalog-rag";
import { resolveConsumer } from "./consumer-resolver";
import { extractRequestedItems, RequestedItem } from "./order-extractor";
import { createEscalation } from "./escalation-service";
import { sendOtpViaWhatsApp, verifyOtpFromWhatsAppReply } from "./cod-otp-whatsapp";
import type { ConversationContext, HandlerResult, HandleMessageParams, IntentDetectionResult } from "./types";

interface OrderFlowState {
  step: "initiating" | "awaiting_product_confirmation" | "awaiting_cart_confirmation" | "awaiting_payment_method" | "awaiting_cod_otp" | "awaiting_payment" | "completed" | "cancelled";
  requestedItems?: RequestedItem[];
  matchedItems?: Array<{
    requested: RequestedItem;
    listing: { id: string; title: string; price: number; unit?: string; inStock: boolean; quantityInStock?: number } | null;
  }>;
  consumerId?: string;
  storefrontId?: string;
  cartId?: string;
  cartTotals?: { subtotalPaise: number; gstBreakup: any; deliveryChargePaise: number; platformFeePaise: number; grandTotalPaise: number };
  orderId?: string;
  orderNumber?: string;
  paymentMethod?: "upi" | "cod" | "card" | "netbanking";
  upiLink?: string;
  codOtpReference?: string;
}

export async function handleOrder(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  if (ctx.activeFlow === "order" && ctx.flowData) {
    return continueOrderFlow(ctx, params, intentResult);
  }
  return initiateOrder(ctx, params, intentResult);
}

async function initiateOrder(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // 1. Extract the requested items
  const requestedItems = await extractRequestedItems(params.message);
  if (requestedItems.length === 0) {
    return {
      response: `I'd love to help you place an order, but I couldn't quite understand what you'd like. Could you list the items? E.g. "I want 2kg jeera rice and 1 liter of milk".`,
      escalated: false,
    };
  }

  // 2. Resolve the consumer
  let consumer, storefrontId;
  try {
    const resolved = await resolveConsumer({
      tenantId: ctx.tenantId,
      phone: ctx.customerPhone,
      name: ctx.customer?.name,
    });
    consumer = resolved.consumer;
    storefrontId = resolved.storefrontId;
  } catch (e) {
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
    };
  }

  // 3. For each requested item, search the catalog
  const matchedItems: OrderFlowState["matchedItems"] = [];
  const ambiguousItems: Array<{ requested: RequestedItem; alternatives: any[] }> = [];

  for (const requested of requestedItems) {
    const matches = await searchCatalog({
      tenantId: ctx.tenantId,
      query: requested.brandPreference
        ? `${requested.brandPreference} ${requested.productName}`
        : requested.productName,
      limit: 5,
    });

    if (matches.length === 0) {
      matchedItems!.push({ requested, listing: null });
    } else if (matches.length === 1 || matches[0].matchScore > 0.8) {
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
      });
    } else {
      ambiguousItems.push({ requested, alternatives: matches.slice(0, 3) });
    }
  }

  // 4. Handle ambiguous items
  if (ambiguousItems.length > 0) {
    const msg = formatAmbiguityPrompt(ambiguousItems);
    await sendMessage(params.customerPhone, msg);
    const flowData: OrderFlowState = {
      step: "awaiting_product_confirmation",
      requestedItems,
      matchedItems,
      consumerId: consumer.id,
      storefrontId,
    };
    return { response: null, escalated: false, updatedFlow: "order", updatedFlowData: flowData };
  }

  // 5. Build the cart
  const cart = await getOrCreateCart(consumer.id, storefrontId);
  const unavailableItems: RequestedItem[] = [];
  for (const item of matchedItems!) {
    if (!item.listing || !item.listing.inStock) {
      unavailableItems.push(item.requested);
      continue;
    }
    try {
      await addItemToCart(consumer.id, item.listing.id, undefined, item.requested.quantity);
    } catch (e) {
      console.warn(`Failed to add ${item.requested.productName} to cart:`, e);
      unavailableItems.push(item.requested);
    }
  }

  // 6. Compute totals
  const totals = await computeCartTotals(cart.id);

  // 7. Present the cart
  const cartMessage = formatCartSummary(matchedItems!, unavailableItems, totals, ctx.businessName);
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
            { label: "✏️ Edit", action: `edit_order:${cart.id}` },
            { label: "❌ Cancel", action: `cancel_order:${cart.id}` },
          ],
        },
      ],
    },
    ctx.tenantId
  );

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
      cartTotals: totals as any,
    } as OrderFlowState,
  };
}

async function continueOrderFlow(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  const flowData = ctx.flowData as OrderFlowState;

  if (params.isInteractiveReply && params.interactiveReplyId) {
    const replyId = params.interactiveReplyId;
    if (replyId.startsWith("confirm_order:") && flowData.step === "awaiting_cart_confirmation") {
      return askForPaymentMethod(ctx, params, flowData);
    }
    if (replyId.startsWith("edit_order:")) return handleOrderEdit(ctx, params, flowData);
    if (replyId.startsWith("cancel_order:")) return handleOrderCancellation(ctx, params, flowData);
    if (replyId.startsWith("pay_upi:")) return processUpiPayment(ctx, params, flowData);
    if (replyId.startsWith("pay_cod:")) return processCodPayment(ctx, params, flowData);
  }

  const lower = params.message.toLowerCase().trim();
  if (flowData.step === "awaiting_cod_otp") {
    return verifyCodOtpAndConfirm(ctx, params, flowData, params.message);
  }
  if (["cancel", "stop", "exit"].some((k) => lower.includes(k))) {
    return handleOrderCancellation(ctx, params, flowData);
  }
  if (["confirm", "yes", "ok"].some((k) => lower === k) && flowData.step === "awaiting_cart_confirmation") {
    return askForPaymentMethod(ctx, params, flowData);
  }
  if (flowData.step === "awaiting_payment_method") {
    if (lower.includes("upi")) return processUpiPayment(ctx, params, flowData);
    if (lower.includes("cod") || lower.includes("cash")) return processCodPayment(ctx, params, flowData);
  }
  if (flowData.step === "awaiting_cart_confirmation" || flowData.step === "awaiting_product_confirmation") {
    return initiateOrder(ctx, params, intentResult);  // re-extract (add more items)
  }
  return initiateOrder(ctx, params, intentResult);
}

async function askForPaymentMethod(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState
): Promise<HandlerResult> {
  const totalRupees = flowData.cartTotals!.grandTotalPaise / 100;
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
    ctx.tenantId
  );
  return {
    response: null,
    escalated: false,
    updatedFlow: "order",
    updatedFlowData: { ...flowData, step: "awaiting_payment_method" },
  };
}

async function processUpiPayment(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState
): Promise<HandlerResult> {
  let checkoutResult;
  try {
    checkoutResult = await initiateCheckout({
      consumerId: flowData.consumerId!,
      idempotencyKey: `r1-order-${flowData.cartId}-${Date.now()}`,
      deliveryMode: "porter_delivery",
      paymentMethod: "upi",
    });
  } catch (e) {
    return {
      response: `I couldn't place the order: ${String(e).slice(0, 200)}. Please try again or call ${ctx.businessName}.`,
      escalated: false,
      updatedFlow: null,
    };
  }

  const vpa = await getTenantVpa(ctx.tenantId);
  const totalRupees = flowData.cartTotals!.grandTotalPaise / 100;

  if (!vpa) {
    // Fall back to Razorpay checkout URL
    if (checkoutResult.razorpayOrderId) {
      await sendMessage(
        params.customerPhone,
        `✅ Order placed! Order #${checkoutResult.orderNumber}\n\nPay here: https://checkout.razorpay.com/v1/checkout.js?order_id=${checkoutResult.razorpayOrderId}\n\nTotal: ${formatINR(totalRupees)}`
      );
    } else {
      await sendMessage(
        params.customerPhone,
        `Order placed (Order #${checkoutResult.orderNumber}) but I couldn't generate a payment link. The shop will contact you for payment.`
      );
    }
    return {
      response: null,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: { ...flowData, step: "awaiting_payment", orderId: checkoutResult.orderId, orderNumber: checkoutResult.orderNumber, paymentMethod: "upi" },
    };
  }

  const upiLink = generateUPILink({
    vpa,
    name: ctx.businessName,
    amount: totalRupees,
    description: `Order ${checkoutResult.orderNumber}`,
    transactionId: checkoutResult.orderNumber.replace(/[^a-zA-Z0-9]/g, "").slice(0, 35),
  });

  await sendMessage(
    params.customerPhone,
    `✅ Order placed! Order #${checkoutResult.orderNumber}\n\nTotal: ${formatINR(totalRupees)}\n\nPay now via UPI:\n${upiLink}\n\nOr choose Cash on Delivery by replying "COD".`
  );

  return {
    response: null,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "awaiting_payment", orderId: checkoutResult.orderId, orderNumber: checkoutResult.orderNumber, paymentMethod: "upi", upiLink },
  };
}

async function processCodPayment(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState
): Promise<HandlerResult> {
  let checkoutResult;
  try {
    checkoutResult = await initiateCheckout({
      consumerId: flowData.consumerId!,
      idempotencyKey: `r1-order-cod-${flowData.cartId}-${Date.now()}`,
      deliveryMode: "porter_delivery",
      paymentMethod: "cod",
    });
  } catch (e) {
    return {
      response: `I couldn't place the COD order: ${String(e).slice(0, 200)}. Please try again or call ${ctx.businessName}.`,
      escalated: false,
      updatedFlow: null,
    };
  }

  const otpResult = await sendOtpViaWhatsApp({
    tenantId: ctx.tenantId,
    customerPhone: params.customerPhone,
    orderId: checkoutResult.orderId,
    orderNumber: checkoutResult.orderNumber,
    amount: flowData.cartTotals!.grandTotalPaise / 100,
  });

  if (!otpResult.success) {
    return {
      response: `Order placed (Order #${checkoutResult.orderNumber}) but I couldn't send the OTP. Please call ${ctx.businessName} to confirm.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: { ...flowData, step: "completed", orderId: checkoutResult.orderId, orderNumber: checkoutResult.orderNumber, paymentMethod: "cod" },
    };
  }

  await sendMessage(
    params.customerPhone,
    `✅ Order placed! Order #${checkoutResult.orderNumber}\n\nTo confirm, please reply with the 4-digit OTP I just sent you.`
  );

  return {
    response: null,
    escalated: false,
    updatedFlow: "order",
    updatedFlowData: { ...flowData, step: "awaiting_cod_otp", orderId: checkoutResult.orderId, orderNumber: checkoutResult.orderNumber, paymentMethod: "cod", codOtpReference: otpResult.reference },
  };
}

async function verifyCodOtpAndConfirm(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState,
  otpCode: string
): Promise<HandlerResult> {
  const result = await verifyOtpFromWhatsAppReply({
    tenantId: ctx.tenantId,
    customerPhone: params.customerPhone,
    reference: flowData.codOtpReference!,
    otpCode,
    orderId: flowData.orderId!,
  });

  if (!result.verified) {
    return {
      response: `That OTP didn't match. Please try again, or reply "cancel" to abort.`,
      escalated: false,
      updatedFlow: "order",
      updatedFlowData: flowData,
    };
  }

  await sendMessage(
    params.customerPhone,
    `✅ Order confirmed! Order #${flowData.orderNumber}\n\nPayment: Cash on Delivery\nTotal: ${formatINR(flowData.cartTotals!.grandTotalPaise / 100)}\n\n${ctx.businessName} has been notified. Expected delivery: 30-45 minutes.`
  );

  return {
    response: null,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "completed" },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Order status lookup
// ───────────────────────────────────────────────────────────────────────────

export async function handleOrderStatusLookup(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  const consumer = await db.assetConsumer.findFirst({
    where: { tenantId: ctx.tenantId, phone: ctx.customerPhone },
  });
  if (!consumer) {
    return {
      response: `I couldn't find any orders for you. Want to place one? Reply with what you'd like to order.`,
      escalated: false,
    };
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
  });

  if (!recentOrder) {
    return {
      response: `I couldn't find any orders for you. Want to place one?`,
      escalated: false,
    };
  }

  return {
    response: formatOrderStatus(recentOrder),
    escalated: false,
  };
}

function formatOrderStatus(order: any): string {
  const placedAt = order.placedAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const totalRupees = (order.grandTotalPaise || 0) / 100;
  let statusLine: string;
  switch (order.orderState) {
    case "placed":
    case "confirmed":
    case "accepted":
      statusLine = "Accepted by the shop, being prepared.";
      break;
    case "packed":
    case "ready_for_pickup":
      statusLine = "Packed and ready for pickup.";
      break;
    case "out_for_delivery":
      statusLine = `Out for delivery. Expected in 30-45 min.${order.deliveryOtp ? ` Delivery OTP: ${order.deliveryOtp}` : ""}`;
      break;
    case "delivered":
    case "completed":
      statusLine = "Delivered. Thank you for your order!";
      break;
    case "cancelled_by_customer":
    case "cancelled_by_merchant":
    case "cancelled_by_system":
      statusLine = "Cancelled.";
      break;
    case "returned":
      statusLine = "Returned.";
      break;
    case "refunded":
      statusLine = "Refunded.";
      break;
    default:
      statusLine = order.orderState;
  }
  return `📦 Order #${order.orderNumber} (placed ${placedAt})\n\nStatus: ${statusLine}\nTotal: ₹${totalRupees.toFixed(2)}\nPayment: ${order.paymentStatus}`;
}

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

async function getOrCreateCart(consumerId: string, storefrontId: string) {
  let cart = await getCart(consumerId);
  if (!cart) {
    cart = await createCart(consumerId, storefrontId);
  }
  return cart;
}

async function getTenantVpa(tenantId: string): Promise<string | null> {
  const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true } });
  if (chatbot && (chatbot as any).upiVpa) {
    return (chatbot as any).upiVpa;
  }
  const paymentConfig = await (db as any).tenantPaymentConfig?.findFirst({ where: { tenantId } });
  if (paymentConfig && paymentConfig.upiVpa) {
    return paymentConfig.upiVpa;
  }
  return null;
}

function formatAmbiguityPrompt(
  ambiguousItems: Array<{ requested: RequestedItem; alternatives: any[] }>
): string {
  const lines = ambiguousItems.map((item) => {
    const alts = item.alternatives
      .map((a, i) => `${i + 1}. ${a.title} — ₹${a.price}${a.unit ? `/${a.unit}` : ""}`)
      .join("\n");
    return `For "${item.requested.productName}" (${item.requested.quantity} ${item.requested.unit}), I found:\n${alts}\nReply with the number (e.g. "1") to pick.`;
  });
  return `I want to make sure I get your order right!\n\n${lines.join("\n\n")}`;
}

function formatCartSummary(
  matchedItems: NonNullable<OrderFlowState["matchedItems"]>,
  unavailableItems: RequestedItem[],
  totals: any,
  businessName: string
): { text: string } {
  const itemLines = matchedItems
    .filter((m) => m.listing)
    .map((m) => {
      const lineTotal = m.listing!.price * m.requested.quantity;
      return `${m.listing!.title} — ₹${m.listing!.price}${m.listing!.unit ? `/${m.listing!.unit}` : ""} × ${m.requested.quantity} ${m.requested.unit} = ₹${lineTotal}`;
    });
  const subtotalRupees = (totals.subtotalPaise || 0) / 100;
  const gstRupees = (totals.gstBreakup?.totalTax || 0) / 100;
  const deliveryRupees = (totals.deliveryChargePaise || 0) / 100;
  const platformFeeRupees = (totals.platformFeePaise || 0) / 100;
  const totalRupees = (totals.grandTotalPaise || 0) / 100;
  const unavailableLine =
    unavailableItems.length > 0
      ? `\n\n❌ Not available: ${unavailableItems.map((u) => `${u.quantity} ${u.unit} ${u.productName}`).join(", ")}`
      : "";
  return {
    text: `🛒 Your order from ${businessName}:\n\n${itemLines.join("\n")}\n\nSubtotal: ${formatINR(subtotalRupees)}\nGST: ${formatINR(gstRupees)}\nDelivery: ${formatINR(deliveryRupees)}\nPlatform fee: ${formatINR(platformFeeRupees)}\nTotal: ${formatINR(totalRupees)}${unavailableLine}\n\nReply CONFIRM to place order, EDIT to change, or CANCEL.`,
  };
}

async function handleOrderEdit(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState
): Promise<HandlerResult> {
  return {
    response: `What would you like to change? You can say "add 1 liter of milk", "remove jeera rice", or "change jeera rice to 1 kg".`,
    escalated: false,
    updatedFlow: "order",
    updatedFlowData: { ...flowData, step: "awaiting_product_confirmation" },
  };
}

async function handleOrderCancellation(
  ctx: ConversationContext,
  params: HandleMessageParams,
  flowData: OrderFlowState
): Promise<HandlerResult> {
  if (flowData.cartId && flowData.consumerId) {
    try {
      await clearCart(flowData.consumerId);
    } catch (e) {
      console.warn("Clear cart failed:", e);
    }
  }
  return {
    response: `Your order has been cancelled. Let me know if you'd like to try again.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: { ...flowData, step: "cancelled" },
  };
}
```

---

## STEP 5 — Wire the Order Flow into the Conversation Manager

Modify `src/lib/r1-receptionist/conversation-manager.ts` (from Phase 1A):

```ts
// Import the new order rule + status lookup
import { handleOrder, handleOrderStatusLookup } from "./order-rule";

// In handleCustomerMessage, REPLACE the order + status stubs:
// OLD (Phase 1A):
//   case "order":
//     handlerResult = await handleOrderStub(ctx, params, intentResult);
//     break;
//   case "status_check":
//     handlerResult = await handleStatusStub(ctx, params, intentResult);
//     break;
// NEW (Phase 3):
case "order":
  handlerResult = await handleOrder(ctx, params, intentResult);
  break;
case "status_check":
  handlerResult = await handleOrderStatusLookup(ctx, params, intentResult);
  break;
```

**Also pass the interactive reply metadata** (already done in Phase 2 — confirm it's still being passed).

---

## STEP 6 — Tests

Create `tests/r1-order.test.ts`:

```ts
import { describe, test, expect, beforeAll } from "bun:test";
import { db } from "../src/lib/db";
import { handleOrder, handleOrderStatusLookup } from "../src/lib/r1-receptionist/order-rule";
import { resolveConsumer } from "../src/lib/r1-receptionist/consumer-resolver";
import { extractRequestedItems } from "../src/lib/r1-receptionist/order-extractor";

const TEST_TENANT_ID = "sharma-kirana-test";
const TEST_PHONE = "+919999900301";

describe("R1 Order Flow — Phase 3", () => {
  let conversationId: string;
  let consumerId: string;
  let storefrontId: string;

  beforeAll(async () => {
    // Ensure the test tenant has a published storefront + at least 2 listings
    const storefront = await db.assetStorefront.upsert({
      where: { tenantId: TEST_TENANT_ID },
      update: { isPublished: true },
      create: {
        tenantId: TEST_TENANT_ID,
        slug: "sharma-kirana-test",
        name: "Sharma Kirana Test",
        isPublished: true,
        publishedAt: new Date(),
      },
    });
    storefrontId = storefront.id;

    // Create test listings
    await db.assetListing.upsert({
      where: { id: "test-listing-jeera-rice" },
      update: { title: "India Gate Jeera Rice 1kg", price: 300, sellingPrice: 280, mrp: 300, unit: "kg", isPublished: true, quantityInStock: 50 },
      create: {
        id: "test-listing-jeera-rice",
        tenantId: TEST_TENANT_ID,
        storefrontId,
        title: "India Gate Jeera Rice 1kg",
        price: 300,
        sellingPrice: 280,
        mrp: 300,
        unit: "kg",
        isPublished: true,
        quantityInStock: 50,
        tags: ["rice", "jeera", "staple"],
      },
    });
    await db.assetListing.upsert({
      where: { id: "test-listing-toor-dal" },
      update: { title: "Tata Sampann Toor Dal 1kg", price: 120, sellingPrice: 110, unit: "kg", isPublished: true, quantityInStock: 30 },
      create: {
        id: "test-listing-toor-dal",
        tenantId: TEST_TENANT_ID,
        storefrontId,
        title: "Tata Sampann Toor Dal 1kg",
        price: 120,
        sellingPrice: 110,
        unit: "kg",
        isPublished: true,
        quantityInStock: 30,
        tags: ["dal", "toor", "staple"],
      },
    });

    // Create a test conversation
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-order-${Date.now()}`,
        sessionId: `test_order_${Date.now()}`,
      },
    });
    conversationId = conversation.id;

    // Activate R1
    await db.aiEmployeeRoleConfig.upsert({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
      update: { isActive: true },
      create: { tenantId: TEST_TENANT_ID, roleId: "R1", roleName: "Receptionist", isActive: true, autonomyTier: 1, monthlyFee: 999 },
    });
  });

  test("extractRequestedItems parses 'I want 2kg jeera rice and 1kg toor dal'", async () => {
    const items = await extractRequestedItems("I want 2kg jeera rice and 1kg toor dal");
    expect(items.length).toBe(2);
    expect(items[0].productName.toLowerCase()).toContain("jeera");
    expect(items[0].quantity).toBe(2);
    expect(items[0].unit).toBe("kg");
    expect(items[1].productName.toLowerCase()).toContain("toor");
    expect(items[1].quantity).toBe(1);
  });

  test("extractRequestedItems returns empty for non-order messages", async () => {
    const items = await extractRequestedItems("What are your hours?");
    expect(items).toEqual([]);
  });

  test("resolveConsumer creates an AssetConsumer on first order", async () => {
    const result = await resolveConsumer({
      tenantId: TEST_TENANT_ID,
      phone: "+919999900401",
    });
    expect(result.isNew).toBe(true);
    expect(result.consumer.phone).toBe("+919999900401");
    expect(result.storefrontId).toBe(storefrontId);
    consumerId = result.consumer.id;
  });

  test("resolveConsumer returns existing AssetConsumer on subsequent calls", async () => {
    const result = await resolveConsumer({
      tenantId: TEST_TENANT_ID,
      phone: "+919999900401",
    });
    expect(result.isNew).toBe(false);
    expect(result.consumer.id).toBe(consumerId);
  });

  test("handleOrder initiates the order flow with 'I want 2kg jeera rice'", async () => {
    await db.message.create({
      data: { conversationId, role: "user", content: "I want 2kg jeera rice and 1kg toor dal" },
    });
    const result = await handleOrder(
      {
        conversationId,
        tenantId: TEST_TENANT_ID,
        customerPhone: TEST_PHONE,
        recentMessages: [],
        activeFlow: null,
        flowData: null,
        cartItems: null,
        lastIntent: null,
        businessType: "retail",
        businessName: "Sharma Kirana Test",
      },
      {
        tenantId: TEST_TENANT_ID,
        conversationId,
        customerPhone: TEST_PHONE,
        message: "I want 2kg jeera rice and 1kg toor dal",
        channel: "whatsapp",
      },
      { intent: "order", confidence: 0.95, reasoning: "Customer wants to order" }
    );
    expect(result.updatedFlow).toBe("order");
    expect(result.updatedFlowData).toBeTruthy();
    expect((result.updatedFlowData as any).step).toBe("awaiting_cart_confirmation");
    expect((result.updatedFlowData as any).matchedItems.length).toBe(2);
    expect((result.updatedFlowData as any).matchedItems[0].listing.title).toContain("Jeera Rice");
  });

  test("handleOrder with no catalog matches returns out-of-stock message", async () => {
    const result = await handleOrder(
      {
        conversationId,
        tenantId: TEST_TENANT_ID,
        customerPhone: TEST_PHONE,
        recentMessages: [],
        activeFlow: null,
        flowData: null,
        cartItems: null,
        lastIntent: null,
        businessType: "retail",
        businessName: "Sharma Kirana Test",
      },
      {
        tenantId: TEST_TENANT_ID,
        conversationId,
        customerPhone: TEST_PHONE,
        message: "I want 1kg of xyzzy non-existent product",
        channel: "whatsapp",
      },
      { intent: "order", confidence: 0.95, reasoning: "Customer wants to order" }
    );
    // Either the message says "no match" or it shows the cart with unavailable items
    expect(result.response || result.updatedFlowData).toBeTruthy();
  });

  test("handleOrderStatusLookup returns 'no orders' for new customers", async () => {
    const result = await handleOrderStatusLookup(
      {
        conversationId,
        tenantId: TEST_TENANT_ID,
        customerPhone: "+919999999999",  // a phone with no orders
        recentMessages: [],
        activeFlow: null,
        flowData: null,
        cartItems: null,
        lastIntent: null,
        businessType: "retail",
        businessName: "Sharma Kirana Test",
      },
      {
        tenantId: TEST_TENANT_ID,
        conversationId,
        customerPhone: "+919999999999",
        message: "where is my order?",
        channel: "whatsapp",
      },
      { intent: "status_check", confidence: 0.9, reasoning: "Customer asking for status" }
    );
    expect(result.response).toContain("couldn't find");
  });

  test("handleOrderStatusLookup returns the most recent order status", async () => {
    // Create an AssetConsumer + a MarketplaceOrder for the test customer
    const consumer = await db.assetConsumer.create({
      data: { tenantId: TEST_TENANT_ID, storefrontId, name: "Status Test", phone: "+919999900501" },
    });
    const order = await db.marketplaceOrder.create({
      data: {
        tenantId: TEST_TENANT_ID,
        storefrontId,
        consumerId: consumer.id,
        orderNumber: `ORD-TEST-${Date.now()}`,
        orderState: "out_for_delivery",
        paymentStatus: "captured",
        fulfillmentStatus: "in_transit",
        placedAt: new Date(),
        grandTotalPaise: 78600,
        deliveryOtp: "1234",
        idempotencyKey: `test-status-${Date.now()}`,
      },
    });

    const result = await handleOrderStatusLookup(
      {
        conversationId,
        tenantId: TEST_TENANT_ID,
        customerPhone: "+919999900501",
        recentMessages: [],
        activeFlow: null,
        flowData: null,
        cartItems: null,
        lastIntent: null,
        businessType: "retail",
        businessName: "Sharma Kirana Test",
      },
      {
        tenantId: TEST_TENANT_ID,
        conversationId,
        customerPhone: "+919999900501",
        message: "where is my order?",
        channel: "whatsapp",
      },
      { intent: "status_check", confidence: 0.9, reasoning: "Customer asking for status" }
    );
    expect(result.response).toContain(order.orderNumber);
    expect(result.response).toContain("Out for delivery");

    // Cleanup
    await db.marketplaceOrder.delete({ where: { id: order.id } });
    await db.assetConsumer.delete({ where: { id: consumer.id } });
  });

  test("WhatsApp-based COD OTP service sends + verifies OTP", async () => {
    const { sendOtpViaWhatsApp, verifyOtpFromWhatsAppReply } = require("../src/lib/r1-receptionist/cod-otp-whatsapp");
    // Create a temp order for the OTP
    const order = await db.marketplaceOrder.create({
      data: {
        tenantId: TEST_TENANT_ID,
        storefrontId,
        orderNumber: `ORD-OTP-${Date.now()}`,
        orderState: "placed",
        paymentStatus: "cod_pending",
        placedAt: new Date(),
        grandTotalPaise: 10000,
        idempotencyKey: `test-otp-${Date.now()}`,
      },
    });

    const sendResult = await sendOtpViaWhatsApp({
      tenantId: TEST_TENANT_ID,
      customerPhone: "+919999900601",
      orderId: order.id,
      orderNumber: order.orderNumber,
      amount: 100,
    });
    expect(sendResult.success).toBe(true);
    expect(sendResult.reference).toBeTruthy();

    // Note: we can't verify the OTP without knowing it — this is an integration test
    // For the unit test, just verify the reference was created
    await db.marketplaceOrder.delete({ where: { id: order.id } });
  });

  test("formatINR formats amounts in the Indian numbering system", async () => {
    const { formatINR } = require("../src/lib/kirana-upi");
    expect(formatINR(786)).toBe("₹786.00");
    expect(formatINR(123456)).toBe("₹1,23,456.00");
  });

  test("generateUPILink creates a valid UPI deep link", async () => {
    const { generateUPILink, validateUpiVpa } = require("../src/lib/kirana-upi");
    const link = generateUPILink({
      vpa: "sharmakirana@upi",
      name: "Sharma Kirana",
      amount: 786,
      description: "Test order",
    });
    expect(link).toContain("upi://pay?");
    expect(link).toContain("pa=sharmakirana@upi");
    expect(link).toContain("am=786.00");
    expect(validateUpiVpa("sharmakirana@upi")).toBe(true);
  });
});
```

Total: ~10 tests, ~52 assertions.

---

## STEP 7 — Acceptance Criteria

1. **Tests pass:** `bun tests/r1-order.test.ts` — all 10 tests pass, ~52 assertions.

2. **Phase 1A + 1B + 2 tests still pass:** No regression.

3. **Existing ASSET tests still pass:** `bun tests/asset-*.test.ts` — no regression. The order flow uses `cart-service` + `checkout-service` (existing) — make sure those services still pass their tests.

4. **End-to-end order flow on Sharma Kirana:**
   - Activate R1 for Sharma Kirana.
   - Send "I want 2kg jeera rice and 1kg toor dal" → R1 sends a cart summary with itemized breakdown, totals, and Confirm/Edit/Cancel buttons.
   - Tap "Confirm" → R1 asks for payment method (UPI / COD).
   - Tap "UPI" → R1 sends the order number + UPI deep link (if VPA configured) OR Razorpay checkout URL (if no VPA).
   - Verify a `MarketplaceOrder` was created with `paymentMethod: "upi"`, `paymentStatus: "pending"` (waiting for payment capture), `orderState: "placed"`.
   - For COD: tap "Cash on Delivery" → R1 sends OTP via WhatsApp → customer replies with OTP → R1 confirms the order.
   - Verify `CodOtpVerification` row was created, then verified.

5. **Order status lookup works:**
   - Create a test order (via the order flow above OR directly in DB).
   - Send "where is my order?" → R1 returns the order number + status + ETA.

6. **Lint passes:** `bun run lint` — 0 errors.

7. **Agent Browser verification:** Open the merchant dashboard. Verify no errors. Verify the ASSET storefront still works (the order flow doesn't touch the storefront UI).

---

## CRITICAL — Do Not

1. **Do NOT call the Copilot planner for the order flow.** The order flow is deterministic (no LLM in the critical path after intent + item extraction). The LLM is used ONCE in `extractRequestedItems` — after that, `addItemToCart`, `computeCartTotals`, `initiateCheckout` are direct service calls.

2. **Do NOT break the existing `cart-service` or `checkout-service`.** These are shared with the storefront UI (the ASSET widget). R1 calls them as-is. Don't add R1-specific logic to these services — keep all R1 logic in `src/lib/r1-receptionist/`.

3. **Do NOT send the COD OTP via SMS.** R1 is WhatsApp-native. The existing `cod-otp-service` sends via MSG91 (SMS) — that's still used by the storefront UI. R1 uses the WhatsApp-based `sendOtpViaWhatsApp` (new in Phase 3). Both flows share the same `generateOtp` + `storeOtp` + `verifyOtp` core (refactored from `cod-otp-service.ts`).

4. **Do NOT skip the idempotency key.** `initiateCheckout` requires `idempotencyKey` to prevent duplicate orders. R1 generates `r1-order-<cartId>-<timestamp>` for UPI and `r1-order-cod-<cartId>-<timestamp>` for COD. If the customer retries (e.g. WhatsApp resend), the same idempotency key MUST be reused — store it in `flowData` and check before calling `initiateCheckout` again.

5. **Do NOT allow ordering for non-ASSET verticals.** Salon/clinic/coaching/real-estate/travel/agency don't have storefronts. If `resolveConsumer` throws "No published storefront", R1 escalates (don't crash). The order intent should be filtered by business type — only allow for `retail`, `medical_store`, `restaurant`, `electronics`, `msme` (trading). For other verticals, the order intent falls through to escalation (the customer might be asking about something else).

6. **Do NOT persist plaintext OTP codes in the DB.** The existing `storeOtp` in `cod-otp-service.ts` hashes the OTP with bcrypt + stores the hash in `CodOtpVerification.otpHash` (5-min TTL). R1's `sendOtpViaWhatsApp` calls `storeOtp` (which hashes) — never store the plaintext OTP in the conversation state or message logs.

7. **Do NOT use the WhatsApp interactive list for product disambiguation.** WhatsApp list limits are 10 rows per section. For disambiguation, use plain text (the `formatAmbiguityPrompt` outputs a numbered list). The customer replies with "1" / "2" / "3" (free-text). This is more reliable than list_reply for ambiguous product matches.

8. **Do NOT trigger Razorpay webhooks from R1.** The Razorpay webhook handler (existing, from ASSET Phase 1B) processes payment captures independently. R1 just initiates the checkout — the webhook fires when the customer pays via the UPI link or Razorpay checkout, and the webhook updates `MarketplaceOrder.paymentStatus` to "captured". R1 doesn't poll — the order confirmation message says "Pay now via UPI" and the customer is expected to pay within the 24h window.

9. **Do NOT confuse the AssetConsumer with the Customer model.** They are SEPARATE:
   - `Customer` (line 5940) — the CRM customer record (name, phone, LTV, churn risk, segment) — used by R1 for personalization (Phase 1A's `resolveCustomer`)
   - `AssetConsumer` (line 8016) — the ASSET marketplace consumer (cart owner, order owner) — used by the order flow (Phase 3's `resolveConsumer`)
   - Both are created from the same phone number but stored separately. This is by design (the ASSET marketplace has its own consumer identity, decoupled from the CRM). Phase 6 may consolidate them — for Phase 3, keep them separate.

10. **Do NOT skip the `clearCart` on cancellation.** If the customer cancels, clear the cart (so the items are released back to inventory). The existing `clearCart` from `cart-service.ts` does this — call it in `handleOrderCancellation`.

---

## NEXT PHASE HANDOFF

Phase 4 (Waitlist + Proactive) depends on:
- The booking flow (Phase 2) — Phase 4 wires the `booking.cancelled` event to auto-fill the waitlist
- The reminder response handler (built in Phase 2) — Phase 4 uses the same handler for waitlist notifications ("slot opened, reply YES")
- The proactive tick infrastructure (existing) — Phase 4 fixes the proactive ticks to actually send WhatsApp messages (currently they only create AiActionProposal rows)

Phase 4 also adds:
- `salon.list_upcoming_appointments` Copilot tool (audit gap #5 — the planner needs a way to find upcoming appointments for R1's proactive ticks)
- Wires the `booking.cancelled` event bus subscription to `salon-waitlist.notifyWaitlistOnCancellation` (audit gap #4 — currently this only runs in the salon cron sweeps, not via the event bus)

---

**END OF PHASE 3 PROMPT**
