// src/lib/abandoned-cart-service.ts
//
// ASSET marketplace abandoned-cart recovery service — Phase 3 + Phase 4.
//
// Carts become "abandoned" when a consumer adds items but never checks out.
// Two trigger paths:
//   1. markStaleCartsAsAbandoned() cron — carts with status=draft + updatedAt
//      < now - 30 min. Runs every 5-15 min. For each stale cart, snapshot it
//      to AbandonedCart, release reserved stock, set cart.status="expired".
//   2. markCartAbandoned(cartId) — explicit single-cart call (e.g. when a
//      consumer opens the app on a different storefront and the previous
//      draft cart gets aged out).
//
// The AbandonedCart row preserves:
//   - itemsJson (the full cart items snapshot, so the recovery flow can
//     rebuild a fresh cart for the consumer)
//   - totalAmountPaise (the cart grand total at abandonment time, so the
//     recovery message can say "you left ₹459 in your cart")
//   - storefrontId + tenantId (so the recovery flow knows which storefront
//     to rebuild for — the reorder endpoint can use the same addItemToCart
//     pattern)
//
// Recovery: when the consumer reopens the app or clicks a recovery email/
// WhatsApp/push, the consumer app calls a recovery endpoint that calls
// reorder() (reorder-service) on the AbandonedCart.itemsJson. The recovery
// channel is recorded via recoverAbandonedCart(abandonedCartId, channel).
//
// Stock model: at addItemToCart time, InventoryItem.quantityInStock is
// decremented + reservedStock incremented. When a cart is abandoned, those
// reservations must be released so the merchant's live stock is correct.
// This service releases them inline (mirrors cart-service's
// releaseInventoryForItem private helper, kept inline to avoid a circular
// import — see the note in promo-service.ts for the same pattern).
//
// ─── Phase 4 — AI WhatsApp recovery ────────────────────────────────────────
// Phase 4 adds two new functions:
//   - sendAbandonedCartRecoveryWhatsApp(abandonedCartId) — generates an AI-
//     personalized WhatsApp recovery message (uses Z.AI to write the body
//     in the consumer's preferred language + tone, mentions the actual
//     items in the cart + the total) + "sends" it (dev stub — console.log
//     since there's no real WhatsApp API in dev). In production this would
//     call the WhatsApp Business API via whatsapp-service.
//   - scheduleRecoveryMessages() — cron that walks each AbandonedCart + fires
//     the right recovery message at the right time:
//         1h after abandonment → push notification
//        24h after abandonment → WhatsApp message
//        72h after abandonment → WhatsApp + coupon
//         7d after abandonment → mark expired (no more recovery)
//     Idempotency: uses the AbandonedCart.status field as a state machine —
//     active → push_sent → whatsapp_sent → coupon_sent → expired. Atomic
//     transitions via updateMany with the from-status filter so a duplicate
//     cron tick can't double-send.

import { db } from "@/lib/db"
import type { CartItem } from "@/lib/cart-service"
import { getZai } from "@/lib/ai"

// ─── Types ─────────────────────────────────────────────────────────────────

export interface AbandonedCartFilters {
  status?: "active" | "recovered" | "push_sent" | "whatsapp_sent" | "coupon_sent" | "expired"
  storefrontId?: string
  consumerId?: string
  abandonedBefore?: Date
  abandonedAfter?: Date
}

export interface AbandonedCartPagination {
  take?: number
  skip?: number
}

// ─── releaseInventoryForItems (private helper, mirrors cart-service) ───────
// Releases the reserved stock for each cart item. Swallows errors per-item
// (so one bad sourceId doesn't break the whole abandonment flow) — same
// pattern as cart-service.releaseStock.
async function releaseInventoryForItems(items: CartItem[]): Promise<void> {
  for (const item of items) {
    if (item.sourceType === "inventory_item" && item.sourceId) {
      try {
        await db.inventoryItem.update({
          where: { id: item.sourceId },
          data: {
            quantityInStock: { increment: item.quantity },
            reservedStock: { decrement: item.quantity },
          },
        })
      } catch (e) {
        console.error(
          `[abandoned-cart-service] releaseInventoryForItem failed for ${item.sourceId}:`,
          e,
        )
      }
    }
  }
}

// ─── markCartAbandoned ─────────────────────────────────────────────────────
// Snapshots the cart to AbandonedCart, releases reserved stock, sets the
// cart to status="expired". Idempotent — if the cart is already in a
// non-draft state (confirmed/checked_out/expired/cancelled), the snapshot
// is skipped (the cart has already moved past abandonment eligibility).
//
// Returns the created AbandonedCart row, or null if the cart was not
// eligible for abandonment.
export async function markCartAbandoned(cartId: string) {
  const cart = await db.cart.findUnique({ where: { id: cartId } })
  if (!cart) throw new Error("Cart not found")
  // Only draft carts can be marked abandoned. A confirmed cart is mid-
  // checkout; an expired/cancelled cart was already processed; a checked_out
  // cart is now a live order.
  if (cart.status !== "draft") return null
  if (!cart.consumerId) {
    // No consumer to recover — just expire the cart + release stock without
    // snapshotting. Keeps the AbandonedCart table clean of orphan carts.
    await releaseInventoryForItems(JSON.parse(cart.items || "[]"))
    await db.cart.update({
      where: { id: cartId },
      data: { status: "expired", updatedAt: new Date() },
    })
    return null
  }

  const items: CartItem[] = JSON.parse(cart.items || "[]")
  if (items.length === 0) {
    // Empty draft cart — no snapshot worth keeping, just expire.
    await db.cart.update({
      where: { id: cartId },
      data: { status: "expired", updatedAt: new Date() },
    })
    return null
  }

  // Create the snapshot BEFORE releasing stock so the itemsJson is the
  // exact set the consumer had in their cart.
  const abandoned = await db.abandonedCart.create({
    data: {
      consumerId: cart.consumerId,
      tenantId: cart.tenantId,
      storefrontId: cart.storefrontId || "",
      cartId: cart.id,
      itemsJson: cart.items,
      totalAmountPaise: cart.grandTotalPaise || 0,
      status: "active",
    },
  })
  await releaseInventoryForItems(items)
  await db.cart.update({
    where: { id: cartId },
    data: { status: "expired", updatedAt: new Date() },
  })
  return abandoned
}

// ─── listAbandonedCarts ──────────────────────────────────────────────────
// Merchant view — list abandoned carts for a tenant with filters. Ordered
// by abandonedAt desc (most recent first). Used by the merchant "abandoned
// cart recovery" dashboard.
export async function listAbandonedCarts(
  tenantId: string,
  filters: AbandonedCartFilters = {},
  pagination: AbandonedCartPagination = {},
) {
  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  if (filters.storefrontId) where.storefrontId = filters.storefrontId
  if (filters.consumerId) where.consumerId = filters.consumerId
  if (filters.abandonedBefore || filters.abandonedAfter) {
    where.abandonedAt = {}
    if (filters.abandonedBefore) where.abandonedAt.lte = filters.abandonedBefore
    if (filters.abandonedAfter) where.abandonedAt.gte = filters.abandonedAfter
  }
  const take = pagination.take ?? 50
  const skip = pagination.skip ?? 0
  const [items, total] = await Promise.all([
    db.abandonedCart.findMany({
      where,
      orderBy: { abandonedAt: "desc" },
      take,
      skip,
    }),
    db.abandonedCart.count({ where }),
  ])
  return { items, total }
}

// ─── listAbandonedCartsForConsumer ─────────────────────────────────────────
// Consumer view — list active (unrecovered) abandoned carts for a consumer,
// across all tenants (since a consumer may shop from multiple storefronts).
// Used by the consumer app's "Continue where you left off" carousel.
export async function listAbandonedCartsForConsumer(consumerId: string) {
  return db.abandonedCart.findMany({
    where: { consumerId, status: "active" },
    orderBy: { abandonedAt: "desc" },
  })
}

// ─── recoverAbandonedCart ──────────────────────────────────────────────────
// Marks an abandoned cart as recovered (status="recovered" + recoveredAt +
// recoveryChannel). Idempotent — calling twice is safe (the second call just
// updates recoveredAt). The actual cart rebuild is done by the reorder
// endpoint (reorder-service) — this function is the audit-trail marker.
export async function recoverAbandonedCart(
  abandonedCartId: string,
  channel: "in_app" | "email" | "whatsapp" | "push" | "sms",
) {
  const existing = await db.abandonedCart.findUnique({
    where: { id: abandonedCartId },
  })
  if (!existing) throw new Error("Abandoned cart not found")
  return db.abandonedCart.update({
    where: { id: abandonedCartId },
    data: {
      status: "recovered",
      recoveredAt: new Date(),
      recoveryChannel: channel,
    },
  })
}

// ─── markStaleCartsAsAbandoned ──────────────────────────────────────────────
// Cron: finds all carts with status=draft + updatedAt < now - 30 min and
// marks each as abandoned via markCartAbandoned. Returns the list of newly
// abandoned cart IDs (for the cron job's log output).
//
// Recommended schedule: every 5-15 minutes. The 30-min threshold matches the
// PRD's "stale = no update for 30 min" definition.
//
// Performance: at our scale (single-digit-thousand concurrent consumers per
// tenant), this is a single SELECT + a small batch of updates per cron tick.
// For very large fleets we'd add a tenantId-sharded queue — out of scope for
// Phase 3.
export async function markStaleCartsAsAbandoned(): Promise<{
  scanned: number
  abandoned: string[]
}> {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000)
  // Only ASSET carts (consumerId set) are eligible — POS carts use a
  // different lifecycle (they're either checked out or cancelled at the
  // counter, never "abandoned").
  const stale = await db.cart.findMany({
    where: {
      status: "draft",
      updatedAt: { lt: cutoff },
      consumerId: { not: null },
    },
    select: { id: true },
  })
  if (stale.length === 0) return { scanned: 0, abandoned: [] }
  const abandoned: string[] = []
  for (const c of stale) {
    try {
      const row = await markCartAbandoned(c.id)
      if (row) abandoned.push(c.id)
    } catch (e) {
      // Per-cart errors shouldn't stop the whole batch — log + continue.
      console.error(
        `[abandoned-cart-service] markCartAbandoned failed for ${c.id}:`,
        e,
      )
    }
  }
  return { scanned: stale.length, abandoned }
}

// ═══════════════════════════════════════════════════════════════════════════
// PHASE 4 — AI WhatsApp recovery + scheduled recovery messages
// ═══════════════════════════════════════════════════════════════════════════

// Recovery timing thresholds (per the Phase 4 spec):
const PUSH_AFTER_HOURS = 1
const WHATSAPP_AFTER_HOURS = 24
const COUPON_AFTER_HOURS = 72
const EXPIRE_AFTER_DAYS = 7

const MS_PER_HOUR = 60 * 60 * 1000
const MS_PER_DAY = 24 * MS_PER_HOUR

// ─── buildAiRecoveryMessage (private) ──────────────────────────────────────
// Calls Z.AI to generate a personalized WhatsApp recovery message for an
// abandoned cart. Returns the message body (string). On AI failure, falls
// back to a generic template. Language is taken from the consumer's
// preferredLanguage if set; otherwise English.
async function buildAiRecoveryMessage(opts: {
  tenantId: string
  consumerId: string | null
  consumerName: string | null
  preferredLanguage: string | null
  items: CartItem[]
  totalAmountPaise: number
  storefrontName: string | null
  includeCoupon: boolean
  couponCode?: string
  discountPct?: number
}): Promise<string> {
  const language = opts.preferredLanguage === "hi" ? "Hindi (Devanagari script)" : "English"
  const itemSummary = opts.items
    .slice(0, 5)
    .map((i) => `${i.title ?? "Item"} x${i.quantity ?? 1}`)
    .join(", ")
  const totalRupees = (opts.totalAmountPaise / 100).toFixed(2)
  const couponLine =
    opts.includeCoupon && opts.couponCode
      ? ` Include this line: "Use code ${opts.couponCode} for ${opts.discountPct ?? 10}% off — only valid for 24 hours."`
      : ""

  const prompt = `Write a short WhatsApp abandoned-cart recovery message from ${opts.storefrontName ?? "our store"} to ${opts.consumerName ?? "the customer"}.

Cart contents: ${itemSummary}
Cart total: ₹${totalRupees}
Language: ${language}
Tone: warm, friendly, helpful — NOT pushy or sales-y.
Length: 2-3 sentences (max 280 chars).
${couponLine}

Do not include any header, footer, or markdown. Just the message body.`

  try {
    const zai = await getZai(opts.tenantId)
    const completion = await zai.chat.completions.create({
      model: "glm-4-flash",
      messages: [
        { role: "system", content: "You write WhatsApp marketing messages for Indian small businesses." },
        { role: "user", content: prompt },
      ],
      temperature: 0.7,
    })
    const body = (completion as any)?.choices?.[0]?.message?.content?.trim()
    if (body && body.length > 0 && body.length <= 500) return body
  } catch (e) {
    console.error(`[abandoned-cart-service] AI recovery message failed:`, e)
  }
  // Fallback template.
  const couponFallback =
    opts.includeCoupon && opts.couponCode
      ? ` Use code ${opts.couponCode} for ${opts.discountPct ?? 10}% off — only valid for 24 hours.`
      : ""
  return `Hi ${opts.consumerName ?? "there"}! You left ${itemSummary} in your cart at ${opts.storefrontName ?? "our store"} (₹${totalRupees}). Tap here to complete your order.${couponFallback}`
}

// ─── sendAbandonedCartRecoveryWhatsApp ──────────────────────────────────────
// Generates an AI-personalized WhatsApp recovery message for an abandoned
// cart + "sends" it. In dev (no real WhatsApp API) we console.log the
// message — in production this would call whatsapp-service.send().
//
// includeCoupon + couponCode + discountPct are optional — when set, the AI
// prompt asks for a coupon-mention line + we generate a one-time coupon.
//
// Returns the generated message body (so the caller can log it / show it
// in the merchant dashboard's "recovery messages sent" view).
export async function sendAbandonedCartRecoveryWhatsApp(
  abandonedCartId: string,
  opts: { includeCoupon?: boolean; couponCode?: string; discountPct?: number } = {},
): Promise<{ ok: boolean; message: string; toPhone: string | null; devStub: boolean }> {
  const cart = await db.abandonedCart.findUnique({ where: { id: abandonedCartId } })
  if (!cart) throw new Error("Abandoned cart not found")
  if (cart.status === "recovered" || cart.status === "expired") {
    return { ok: false, message: `Cart already ${cart.status}`, toPhone: null, devStub: true }
  }

  // Fetch consumer details (preferred language + phone + display name).
  let consumer: {
    phone: string | null
    displayName: string | null
    preferredLanguage: string | null
  } | null = null
  if (cart.consumerId) {
    consumer = await db.assetConsumer.findUnique({
      where: { id: cart.consumerId },
      select: { phone: true, displayName: true, preferredLanguage: true },
    })
  }

  // Fetch storefront name (for the message body).
  let storefrontName: string | null = null
  if (cart.storefrontId) {
    const sf = await db.assetStorefront.findUnique({
      where: { id: cart.storefrontId },
      select: { name: true },
    })
    storefrontName = sf?.name ?? null
  }

  const items: CartItem[] = JSON.parse(cart.itemsJson || "[]")
  const message = await buildAiRecoveryMessage({
    tenantId: cart.tenantId,
    consumerId: cart.consumerId,
    consumerName: consumer?.displayName ?? null,
    preferredLanguage: consumer?.preferredLanguage ?? null,
    items,
    totalAmountPaise: cart.totalAmountPaise,
    storefrontName,
    includeCoupon: opts.includeCoupon ?? false,
    couponCode: opts.couponCode,
    discountPct: opts.discountPct,
  })

  // Dev stub — no real WhatsApp API in dev. In production this would be:
  //   await whatsappService.send({ to: consumer.phone, body: message, type: "template" })
  // For Phase 4 we console.log it so the merchant can see what was generated.
  console.log(
    `[abandoned-cart-service] WhatsApp recovery (dev stub) → to=${consumer?.phone ?? "(no phone)"} cartId=${cart.id}\n  body: ${message}`,
  )

  return {
    ok: true,
    message,
    toPhone: consumer?.phone ?? null,
    devStub: true, // always true in Phase 4 — no real WA API wired yet
  }
}

// ─── generateRecoveryCouponCode (private) ───────────────────────────────────
// Generates a one-time coupon code for the 72h recovery. Pattern:
// "ABANDON-<6 random chars>". Returns the code; the caller is expected to
// create the actual Promotion row via promo-service.createPromotion.
function generateRecoveryCouponCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  let suffix = ""
  for (let i = 0; i < 6; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)]
  }
  return `ABANDON-${suffix}`
}

// ─── scheduleRecoveryMessages (cron) ─────────────────────────────────────────
// Cron — recommended every 30 minutes. Walks each AbandonedCart in the
// right state + fires the right recovery message:
//
//   status="active"            + abandonedAt ≥ 1h ago  → push  → status="push_sent"
//   status="push_sent"         + abandonedAt ≥ 24h ago → WhatsApp → status="whatsapp_sent"
//   status="whatsapp_sent"     + abandonedAt ≥ 72h ago → WhatsApp + coupon → status="coupon_sent"
//   status="coupon_sent"       + abandonedAt ≥ 7d ago  → status="expired"
//
// Transitions are atomic via updateMany with the from-status filter, so a
// duplicate cron tick can't double-send. The push at 1h is a console.log
// stub (Phase 4 has no FCM push wired for abandoned carts — the consumer-
// push-service handles it in Phase 5). The WhatsApp at 24h + 72h call
// sendAbandonedCartRecoveryWhatsApp (which is also a dev stub).
//
// Returns the count of actions taken for the cron log.
export async function scheduleRecoveryMessages(): Promise<{
  push1h: number
  whatsapp24h: number
  whatsappCoupon72h: number
  expired7d: number
  errors: number
}> {
  const now = Date.now()
  const result = { push1h: 0, whatsapp24h: 0, whatsappCoupon72h: 0, expired7d: 0, errors: 0 }

  // 1h push — find active carts abandoned ≥ 1h ago.
  const pushCutoff = new Date(now - PUSH_AFTER_HOURS * MS_PER_HOUR)
  const pushCarts = await db.abandonedCart.findMany({
    where: { status: "active", abandonedAt: { lt: pushCutoff } },
    take: 200,
  })
  for (const c of pushCarts) {
    try {
      // Atomic transition — only this call wins the race.
      const upd = await db.abandonedCart.updateMany({
        where: { id: c.id, status: "active" },
        data: { status: "push_sent" },
      })
      if (upd.count === 0) continue // someone else moved it — skip
      // Send the push (dev stub). In production this would call
      // consumerPushService.sendAbandonedCartPush(c.id).
      console.log(
        `[abandoned-cart-service] scheduleRecoveryMessages push1h → cartId=${c.id} consumerId=${c.consumerId} (dev stub)`,
      )
      result.push1h++
    } catch (e) {
      console.error(`[abandoned-cart-service] push1h failed for ${c.id}:`, e)
      result.errors++
    }
  }

  // 24h WhatsApp — find push_sent carts abandoned ≥ 24h ago.
  const waCutoff = new Date(now - WHATSAPP_AFTER_HOURS * MS_PER_HOUR)
  const waCarts = await db.abandonedCart.findMany({
    where: { status: "push_sent", abandonedAt: { lt: waCutoff } },
    take: 200,
  })
  for (const c of waCarts) {
    try {
      const upd = await db.abandonedCart.updateMany({
        where: { id: c.id, status: "push_sent" },
        data: { status: "whatsapp_sent" },
      })
      if (upd.count === 0) continue
      await sendAbandonedCartRecoveryWhatsApp(c.id, { includeCoupon: false })
      result.whatsapp24h++
    } catch (e) {
      console.error(`[abandoned-cart-service] whatsapp24h failed for ${c.id}:`, e)
      result.errors++
    }
  }

  // 72h WhatsApp + coupon — find whatsapp_sent carts abandoned ≥ 72h ago.
  const couponCutoff = new Date(now - COUPON_AFTER_HOURS * MS_PER_HOUR)
  const couponCarts = await db.abandonedCart.findMany({
    where: { status: "whatsapp_sent", abandonedAt: { lt: couponCutoff } },
    take: 200,
  })
  for (const c of couponCarts) {
    try {
      const upd = await db.abandonedCart.updateMany({
        where: { id: c.id, status: "whatsapp_sent" },
        data: { status: "coupon_sent" },
      })
      if (upd.count === 0) continue
      const couponCode = generateRecoveryCouponCode()
      // In production we'd create a real Promotion row via promo-service
      // here (one-time, 24h validity, 10% off). For Phase 4 we just send
      // the message with the coupon code embedded.
      await sendAbandonedCartRecoveryWhatsApp(c.id, {
        includeCoupon: true,
        couponCode,
        discountPct: 10,
      })
      result.whatsappCoupon72h++
    } catch (e) {
      console.error(`[abandoned-cart-service] whatsappCoupon72h failed for ${c.id}:`, e)
      result.errors++
    }
  }

  // 7d expired — find coupon_sent carts abandoned ≥ 7d ago.
  const expireCutoff = new Date(now - EXPIRE_AFTER_DAYS * MS_PER_DAY)
  const expired = await db.abandonedCart.updateMany({
    where: { status: "coupon_sent", abandonedAt: { lt: expireCutoff } },
    data: { status: "expired" },
  })
  result.expired7d = expired.count

  return result
}
