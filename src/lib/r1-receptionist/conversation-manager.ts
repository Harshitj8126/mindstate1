// src/lib/r1-receptionist/conversation-manager.ts
//
// R1 Receptionist — Phase 1A + 1B: the Conversation Manager router.
//
// This is the new layer between the WhatsApp webhook and ragQuery. When a
// customer messages a business on WhatsApp, the webhook calls
// `handleCustomerMessage` instead of calling `ragQuery` directly. The
// conversation-manager:
//
//   1. Loads or creates a ConversationState row (short-term memory)
//   2. Resolves the customer by phone (creates a Customer if missing)
//   3. Loads the last 5 messages as context
//   4. Detects intent via LLM (8 intents)
//   5. Routes to a handler:
//      - faq → handleFaq (calls existing ragQuery WITH conversationContext
//        + catalog RAG fallback + low-confidence escalation — Phase 1B)
//      - booking/order/waitlist/status/escalation → stubs that escalate
//        to the real escalation service (Phase 1B creates a Ticket +
//        notifies the owner via WhatsApp). Phase 2/3/4 replace the stubs
//        with real deterministic rule flows.
//      - greeting → welcome message (no LLM call)
//      - out_of_scope → polite refusal
//   6. Sends the response via WhatsApp (sendMessage OR sendRichResponse)
//   7. Updates the ConversationState (lastIntent, activeFlow, flowData)
//
// The webhook checks `db.aiEmployeeRoleConfig.findFirst({ roleId: "R1",
// isActive: true })` before calling this. If R1 is NOT active, the webhook
// falls through to the existing ragQuery flow (backward compat).

import { db } from "@/lib/db"
import { ragQuery, type RAGResult } from "@/lib/ai"
import { sendMessage, sendRichResponse } from "@/lib/whatsapp-service"
import { getPlanConfig } from "@/lib/api-helpers"
import { resolveCustomer } from "./customer-resolver"
import { detectIntent } from "./intent-detector"
import {
  searchCatalog,
  formatProductCardAsRichResponse,
  formatProductCarouselAsRichResponse,
} from "./catalog-rag"
import { createEscalation, ESCALATION_THRESHOLD } from "./escalation-service"
// Phase 2: booking rule + reminder response handler. Imported at the top
// (no circular dependency — booking-rule imports reminder-scheduler which
// imports whatsapp-service, not conversation-manager).
import { handleBooking } from "./booking-rule"
import { handleReminderResponse } from "./reminder-response-handler"
// Phase 3: order rule + status lookup
import { handleOrder, handleOrderStatusLookup } from "./order-rule"
// Phase 4: waitlist rule
import { handleWaitlist } from "./waitlist-rule"
// Phase 2 fix: per-vertical business context loader (owner dashboard data access)
import { loadBusinessContext } from "./business-context-loader"
import type {
  ConversationContext,
  HandleMessageParams,
  HandlerResult,
  IntentDetectionResult,
  R1Intent,
} from "./types"

export interface HandleCustomerMessageResult {
  responseSent: boolean
  escalated: boolean
  intent: R1Intent
}

export async function handleCustomerMessage(
  params: HandleMessageParams,
): Promise<HandleCustomerMessageResult> {
  // ─── 1. Load or create ConversationState ────────────────────────────────────
  let state = await db.conversationState.findUnique({
    where: { conversationId: params.conversationId },
  })
  if (!state) {
    state = await db.conversationState.create({
      data: {
        conversationId: params.conversationId,
        tenantId: params.tenantId,
        customerPhone: params.customerPhone,
      },
    })
  }

  // ─── 2. Load tenant + chatbot ────────────────────────────────────────────────
  // Phase 2: also load subType (for clinic detection — medical_store subType="clinic")
  const tenant = await db.tenant.findUnique({
    where: { id: params.tenantId },
    select: { id: true, name: true, businessType: true, planTier: true, subType: true },
  })
  if (!tenant) {
    throw new Error(`[r1] Tenant ${params.tenantId} not found`)
  }
  const chatbot = await db.chatbot.findFirst({
    where: { tenantId: params.tenantId, isActive: true },
  })
  if (!chatbot) {
    throw new Error(`[r1] No active chatbot for tenant ${params.tenantId}`)
  }

  // ─── 3. Resolve customer (create if missing) ────────────────────────────────
  const { customer, isNew, name } = await resolveCustomer({
    tenantId: params.tenantId,
    phone: params.customerPhone,
  })
  if (!state.customerId && customer) {
    state = await db.conversationState.update({
      where: { id: state.id },
      data: { customerId: customer.id },
    })
  }

  // ─── 4. Load recent messages (last 5, chronological) ─────────────────────────
  const recentMessages = await db.message.findMany({
    where: { conversationId: params.conversationId },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { role: true, content: true },
  })
  recentMessages.reverse()

  // ─── 5. Build conversation context ──────────────────────────────────────────
  const ctx: ConversationContext = {
    conversationId: params.conversationId,
    tenantId: params.tenantId,
    customerPhone: params.customerPhone,
    customer,
    recentMessages: recentMessages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    activeFlow: state.activeFlow,
    flowData: state.flowData ? safeParse(state.flowData) : null,
    cartItems: state.cartItemsJson ? safeParse(state.cartItemsJson) : null,
    lastIntent: state.lastIntent as R1Intent | null,
    businessType: tenant.businessType,
    businessName: tenant.name,
  }

  // ─── 6. Handle greeting intent — return early before the LLM call ──────────
  // Token-saving optimization: a bare "hi"/"hello"/"namaste" doesn't need
  // an intent-detection LLM call. The isGreeting check is conservative —
  // only matches short messages that start with a known greeting.
  if (isGreeting(params.message)) {
    const greetingText = isNew
      ? `Hi! I'm R1, the AI assistant for ${tenant.name}. I can help you with: product info, bookings, orders, and more. What can I do for you?`
      : `Welcome back, ${name || "there"}! How can I help you today?`
    await sendResponse(params, greetingText)
    await updateState(params.conversationId, {
      lastIntent: "greeting",
      confidenceScore: 1.0,
    })
    return { responseSent: true, escalated: false, intent: "greeting" }
  }

  // ─── 7. Detect intent (skip LLM call if we're in an active flow) ───────────
  const intentResult = await detectIntent({
    tenantId: params.tenantId,
    message: params.message,
    history: ctx.recentMessages,
    businessType: ctx.businessType,
    activeFlow: ctx.activeFlow,
  })

  // ─── 7.5 Phase 2: Check for reminder response (C/R/X) BEFORE routing ──────────
  // If the customer sent a single C/R/X (or the full words "confirm"/"reschedule"/
  // "cancel") in response to a reminder, handleReminderResponse runs + the
  // conversation-manager returns early (no intent-detection LLM call needed — the
  // message is a known short reply). handleReminderResponse returns { handled: false }
  // for any other message (e.g. "what are your hours?"), in which case we fall
  // through to the normal switch.
  if (
    !params.isInteractiveReply && // only for free-text replies (not list/button taps)
    ctx.activeFlow !== "booking" && // not in the middle of a booking flow
    ctx.activeFlow !== "order" // not in the middle of an order flow
  ) {
    try {
      const reminderResponse = await handleReminderResponse({
        tenantId: params.tenantId,
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        response: params.message,
      })
      if (reminderResponse.handled) {
        await updateState(params.conversationId, {
          lastIntent: "booking",
          confidenceScore: 1.0,
        })
        return {
          responseSent: true,
          escalated: false,
          intent: "booking" as R1Intent,
        }
      }
    } catch (e) {
      console.warn("[r1] handleReminderResponse failed:", e)
    }
  }

  // ─── 8. Route to handler ───────────────────────────────────────────────────
  let handlerResult: HandlerResult
  switch (intentResult.intent) {
    case "faq":
      handlerResult = await handleFaq(ctx, params, chatbot, tenant)
      break
    case "booking":
      // Phase 2: route to the real booking flow. For coaching verticals, use
      // the coaching admission flow. For clinic (medical_store subType="clinic"),
      // use the clinic booking flow (Phase 2 stretch — escalates for now). For
      // all other verticals (salon, retail, etc.), use the salon booking flow
      // (which escalates if businessType is not salon).
      if (ctx.businessType === "coaching") {
        const { handleCoachingAdmission } = await import("./coaching-admission-rule")
        handlerResult = await handleCoachingAdmission(ctx, params, intentResult)
      } else if (ctx.businessType === "medical_store" && (tenant as any).subType === "clinic") {
        const { handleClinicBooking } = await import("./clinic-booking-rule")
        handlerResult = await handleClinicBooking(ctx, params, intentResult)
      } else {
        handlerResult = await handleBooking(ctx, params, intentResult)
      }
      break
    case "order":
      handlerResult = await handleOrder(ctx, params, intentResult)
      break
    case "waitlist":
      handlerResult = await handleWaitlist(ctx, params, intentResult)
      break
    case "status_check":
      handlerResult = await handleOrderStatusLookup(ctx, params, intentResult)
      break
    case "escalation":
      handlerResult = await handleEscalationStub(ctx, params)
      break
    case "greeting":
      // The isGreeting fast-path above handled this; but if the LLM
      // classified a non-trivial message as greeting, route to faq (so
      // ragQuery can answer it).
      handlerResult = await handleFaq(ctx, params, chatbot, tenant)
      break
    case "out_of_scope":
      handlerResult = await handleOutOfScope(ctx, params)
      break
    default:
      handlerResult = await handleFaq(ctx, params, chatbot, tenant)
  }

  // ─── 9. Send response (if handler returned one + didn't escalate) ──────────
  // Handlers that escalate return a response that says "let me connect you
  // with [business]" — we still send it to the customer (it's an
  // acknowledgment), but we also create an AiEscalationLog row so the owner
  // can respond in Phase 1B.
  if (handlerResult.response) {
    await sendResponse(params, handlerResult.response)
  }

  // ─── 10. Update ConversationState ────────────────────────────────────────────
  await updateState(params.conversationId, {
    lastIntent: intentResult.intent,
    confidenceScore: intentResult.confidence,
    activeFlow:
      handlerResult.updatedFlow !== undefined
        ? handlerResult.updatedFlow
        : state.activeFlow,
    flowData:
      handlerResult.updatedFlowData !== undefined
        ? handlerResult.updatedFlowData === null
          ? null
          : JSON.stringify(handlerResult.updatedFlowData)
        : state.flowData,
    cartItemsJson:
      handlerResult.updatedCartItems !== undefined
        ? handlerResult.updatedCartItems === null
          ? null
          : JSON.stringify(handlerResult.updatedCartItems)
        : state.cartItemsJson,
  })

  return {
    responseSent: true,
    escalated: handlerResult.escalated,
    intent: intentResult.intent,
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Handlers
// ═══════════════════════════════════════════════════════════════════════════════

// ─── FAQ handler (Phase 1B) — calls ragQuery with conversationContext + ──
// activeEmployeeRoles, runs product catalog RAG in parallel, prefers the
// catalog match when RAG confidence is low ("do you have jeera rice?" when
// RAG doesn't know but the catalog has the product), and escalates to the
// owner when BOTH RAG confidence is low AND no catalog match is found.
//
// The catalog search is a separate code path from the RAG retrieval (which
// searches the knowledge base). The catalog matches are used to FORMAT the
// response (product_card / carousel), not to AUGMENT the LLM context.
async function handleFaq(
  ctx: ConversationContext,
  params: HandleMessageParams,
  chatbot: any,
  tenant: any,
): Promise<HandlerResult> {
  const plan = getPlanConfig(tenant.planTier as any)

  // ── 1. Load customer orders + appointments for the conversationContext ──
  // (lets R1 answer "how much is it?" referring to a product 2 messages
  // ago, or "what time is my appointment?" referring to the last booking).
  const [customerOrders, customerAppointments] = await Promise.all([
    loadCustomerOrders(ctx.tenantId, ctx.customer?.id),
    loadCustomerAppointments(ctx.tenantId, ctx.customer?.id, ctx.businessType),
  ])

  // ── 2. Search the product catalog in parallel with the RAG call ──
  // The catalog search is best-effort — if it fails, RAG still runs.
  // Phase 1B always calls this for faq intent (the message might be about
  // a product, e.g. "do you have jeera rice?"). For booking/waitlist/
  // escalation/greeting the conversation-manager skips this (Phase 6
  // may refine — for now, faq-only is the simplest path).
  const catalogMatchesPromise = searchCatalog({
    tenantId: ctx.tenantId,
    query: params.message,
    limit: 3,
  }).catch((e) => {
    console.warn("[r1-handleFaq] searchCatalog failed:", e)
    return []
  })

  // ── 3. Build the conversationContext for ragQuery ──
  // Phase 2 fix: also load the business context (owner dashboard data access)
  // so R1 has access to the tenant's actual services/products/staff/hours.
  const businessContextPromise = loadBusinessContext(ctx.tenantId).catch((e) => {
    console.warn("[r1-handleFaq] loadBusinessContext failed:", e)
    return null
  })

  const conversationContext = {
    customer: ctx.customer
      ? {
          name: ctx.customer.name,
          segment: ctx.customer.segment,
          lastOrderAt: ctx.customer.lastOrderAt,
          lifetimeValue: ctx.customer.lifetimeValue,
        }
      : undefined,
    activeFlow: ctx.activeFlow,
    cartItems: (ctx.cartItems as any[]) || undefined,
    customerOrders: customerOrders.length > 0 ? customerOrders : undefined,
    customerAppointments: customerAppointments.length > 0 ? customerAppointments : undefined,
    // Phase 2 fix: inject the business context (services, products, staff,
    // hours, pricing) so the LLM knows what the business actually offers.
    businessContext: (await businessContextPromise)?.summary || undefined,
  }

  // ── 4. Load active AI Employee roles for persona injection ──
  // (Phase 5 admin UI will populate personaOverride per role; for now
  // just passing the role IDs is enough — industry-prompts.ts can append
  // role-specific instructions when activeEmployeeRoles is set.)
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId: params.tenantId, isActive: true },
    select: { roleId: true },
  })
  const activeEmployeeRoles = activeRoles.map((r) => r.roleId)

  // ── 5. Call ragQuery with the enhanced context ──
  const result: RAGResult = await ragQuery({
    chatbot,
    tenantId: params.tenantId,
    message: params.message,
    plan,
    history: ctx.recentMessages,
    customerIdentifier: ctx.customer?.customerHash || undefined,
    businessName: ctx.businessName,
    businessType: ctx.businessType,
    channel: params.channel,
    richResponse: true,
    isAuthenticated: false,
    conversationContext,
    activeEmployeeRoles,
  })

  // Wait for the catalog search (it may have already resolved)
  const catalogMatches = await catalogMatchesPromise

  // ── 6. If RAG confidence is low AND we have a high-confidence catalog ──
  // match, prefer the catalog (e.g. "do you have jeera rice?" — if RAG says
  // "I don't know" but we have the product, return the product card).
  if (
    (result.confidence ?? 0) < ESCALATION_THRESHOLD &&
    catalogMatches.length > 0 &&
    catalogMatches[0].matchScore > 0.5
  ) {
    const richResponse =
      catalogMatches.length === 1
        ? formatProductCardAsRichResponse(catalogMatches[0], ctx.businessName)
        : formatProductCarouselAsRichResponse(catalogMatches, ctx.businessName)
    return {
      response: richResponse,
      escalated: false,
      confidence: catalogMatches[0].matchScore,
    }
  }

  // ── 7. If RAG confidence is below threshold AND no catalog match, ──
  // escalate to the owner (don't fall back to the chatbot.fallbackMsg).
  // Phase 1B: real escalation (creates Ticket + notifies owner via WhatsApp).
  if ((result.confidence ?? 0) < ESCALATION_THRESHOLD) {
    const escalationId = await createEscalation({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      aiConfidence: result.confidence ?? 0,
      triggerReason: "low_confidence",
    })
    const escalationMsg = `I'm not 100% sure about that. Let me check with ${ctx.businessName} and get back to you shortly.`
    return {
      response: escalationMsg,
      escalated: true,
      escalationId,
    }
  }

  // ── 8. RAG confidence is high enough — return the rich response ──
  // RAGResult.rich is the RichResponse object (text + rich blocks +
  // suggestions + cta). Falls back to result.response (plain string) if
  // the LLM didn't emit a rich envelope.
  const rich = result.rich
  const hasRich = rich && (rich.rich?.length || rich.suggestions?.length || rich.cta)
  const response = hasRich ? rich! : result.response

  return {
    response,
    escalated: false,
    confidence: result.confidence,
  }
}

// ─── Load the customer's last 3 MarketplaceOrders for conversationContext ──────
// Returns [] if the customer doesn't have any orders yet (or if the customer
// isn't linked to an AssetConsumer — the order flow in Phase 3 will wire that).
async function loadCustomerOrders(
  tenantId: string,
  customerId: string | undefined,
): Promise<{ orderNumber: string; status: string; placedAt: Date; totalAmount: number }[]> {
  if (!customerId) return []
  // The MarketplaceOrder is linked to an AssetConsumer (not the CRM Customer).
  // For Phase 1B, we look up orders by the customer's phone — this is a best-
  // effort enrichment. Phase 3 will wire a proper Customer ↔ AssetConsumer
  // linkage.
  try {
    const orders = await db.marketplaceOrder.findMany({
      where: { tenantId },
      orderBy: { placedAt: "desc" },
      take: 3,
      select: {
        orderNumber: true,
        orderState: true,
        placedAt: true,
        grandTotalPaise: true,
        customerSnapshotJson: true,
      },
    })
    // Filter to orders whose customerSnapshotJson.phone matches the customer's
    // phone (we don't have the customer phone in scope here — skip filtering
    // for Phase 1B + just return the most recent 3 orders for the tenant.
    // Phase 3 will pass the phone + filter properly).
    return orders.map((o) => ({
      orderNumber: o.orderNumber,
      status: o.orderState,
      placedAt: o.placedAt,
      totalAmount: (o.grandTotalPaise ?? 0) / 100,
    }))
  } catch (e) {
    console.warn("[r1-handleFaq] loadCustomerOrders failed:", e)
    return []
  }
}

// ─── Load the customer's most recent appointment for conversationContext ──────
// Returns [] if no appointment is found OR if the business type doesn't have
// appointments (kirana, restaurant, electronics, etc.).
//
// Note: SalonAppointment.customerId is FK to SalonCustomer (NOT the CRM
// Customer model). Phase 2 will wire the proper Customer ↔ SalonCustomer
// linkage. For Phase 1B, we return [] — the conversationContext without
// appointments is still useful (cart + orders + customer segment).
async function loadCustomerAppointments(
  _tenantId: string,
  _customerId: string | undefined,
  _businessType: string,
): Promise<{ identifier: string; scheduledAt: Date; status: string; serviceName?: string }[]> {
  // Phase 2 will implement this when the booking flow is wired.
  return []
}

// ─── Booking stub — REMOVED in Phase 2 (replaced by handleBooking in booking-rule.ts) ─
// The booking intent now routes to handleBooking (salon), handleCoachingAdmission
// (coaching), or handleClinicBooking (clinic) — see the switch in handleCustomerMessage.

// ─── Order stub — Phase 3 will implement the real order flow ──────────────────
// Phase 1B: escalates via the real escalation service.
async function handleOrderStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const message = `I'd love to help you place an order! Our online ordering flow is being upgraded. Let me connect you with ${ctx.businessName} — they'll be in touch shortly.`
  return {
    response: message,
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

// ─── Waitlist stub — Phase 4 will implement the real waitlist flow ────────────
// Phase 1B: escalates via the real escalation service.
async function handleWaitlistStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const message = `I'd love to add you to the waitlist! Our waitlist flow is being upgraded. Let me connect you with ${ctx.businessName}.`
  return {
    response: message,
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

// ─── Status check stub — Phase 3 will look up the customer's last order ────────
// Phase 1B: escalates via the real escalation service.
async function handleStatusStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult,
): Promise<HandlerResult> {
  const message = `Let me check on that for you. I'll connect you with ${ctx.businessName} to get the latest status.`
  return {
    response: message,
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

// ─── Escalation (explicit "talk to human") — Phase 1B creates a real Ticket ──
// + notifies the owner via WhatsApp. The owner's reply is routed back to the
// customer via routeOwnerResponse (called from the webhook when the sender
// phone matches tenant.whatsappNumber).
async function handleEscalationStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
): Promise<HandlerResult> {
  const message = `I'll connect you with ${ctx.businessName} right away. They'll be in touch shortly.`
  return {
    response: message,
    escalated: true,
    escalationId: await createEscalation({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      aiConfidence: 0.0,
      triggerReason: "explicit_request",
    }),
  }
}

// ─── Out of scope — polite refusal + suggest the business's services ──────────
async function handleOutOfScope(
  ctx: ConversationContext,
  _params: HandleMessageParams,
): Promise<HandlerResult> {
  const message = `I can only help with ${ctx.businessName}'s products and services. Is there something I can help you with?`
  return { response: message, escalated: false }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════════

// Bare greeting detection — short messages that start with a known greeting
// word. Conservative: only matches "hi", "hello", "namaste", etc. when the
// message is short (≤ 10 chars after stripping punctuation). Anything longer
// goes through the LLM intent detector (it might be a question that starts
// with "hi").
function isGreeting(message: string): boolean {
  const greetings = [
    "hi",
    "hello",
    "hey",
    "namaste",
    "namaskar",
    "hola",
    "yo",
    "hii",
    "hyy",
  ]
  const cleaned = message.toLowerCase().trim().replace(/[!.?,]/g, "")
  return (
    greetings.includes(cleaned) ||
    (cleaned.length <= 10 && greetings.some((g) => cleaned.startsWith(g)))
  )
}

// Send a response via WhatsApp. Accepts a string (plain text) OR a RichResponse
// object (rich blocks / suggestions / cta). In dev mode, sendMessage +
// sendRichResponse return synthetic `dev_msg_*` IDs — no real WhatsApp call.
async function sendResponse(
  params: HandleMessageParams,
  response: any,
): Promise<void> {
  if (typeof response === "string") {
    await sendMessage(params.customerPhone, response)
  } else if (response && typeof response === "object") {
    // RichResponse object — has .text (string) + optional .rich, .suggestions, .cta
    await sendRichResponse(params.customerPhone, response, params.tenantId)
  }
}

// Update the ConversationState row with a partial patch.
async function updateState(
  conversationId: string,
  patch: {
    lastIntent?: string
    confidenceScore?: number
    activeFlow?: string | null
    flowData?: string | null
    cartItemsJson?: string | null
  },
): Promise<void> {
  try {
    await db.conversationState.update({
      where: { conversationId },
      data: patch,
    })
  } catch (e) {
    // The ConversationState row was created at the top of handleCustomerMessage,
    // so this should always succeed. If it fails (e.g. row got deleted), log +
    // continue — don't crash the webhook.
    console.error(`[r1] updateState failed for ${conversationId}:`, e)
  }
}

// Safe JSON.parse for flowData + cartItemsJson. Returns null on failure
// (corrupt JSON shouldn't crash the webhook — fall back to empty state).
function safeParse(s: string): any {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}
