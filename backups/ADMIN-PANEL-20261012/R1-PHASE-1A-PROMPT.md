# R1 Receptionist — Phase 1A Implementation Prompt
## Conversation Foundation — ConversationState + Conversation Manager + Customer ID + Intent Detection + WhatsApp Webhook Wiring

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` — read sections 0, 1, 2, 3, 4.7, 6 before starting.
> **Source Audit:** Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` — read the audit report covering the 16 R1-relevant infrastructure components.
> **Previous worklog:** Check `worklog.md` for any prior R1 work (should be none — this is the first R1 implementation phase).
> **Estimated effort:** 2-3 weeks, ~1,500 LOC, ~38 test assertions.
> **Goal:** Build the R1 Conversation Manager — the new layer between the WhatsApp webhook and the RAG/Copilot pipeline. Add the ConversationState Prisma model. Identify customers by phone. Detect intent via LLM. Route to handlers (with stubs for booking/order/waitlist that escalate for now — real flows come in Phases 2/3/4). Rewire the WhatsApp webhook to route through R1.

---

## MISSION

Today the WhatsApp webhook (`src/app/api/v1/whatsapp/webhook/route.ts` → `src/lib/whatsapp-service.ts:receiveMessage` at line 675) takes a customer message, persists it, and immediately calls `ragQuery` (line 1046) for an answer. The AI Employee system (R1 Receptionist config in `src/lib/ai-employee/configs.ts`) is a separate codepath — `runEmployeeTick` runs scheduled ticks that produce `AiActionProposal` rows nobody sees. The chatbot and the AI Employee don't share context, tools, or conversation history.

This phase builds the **foundation**: the R1 Conversation Manager, inserted between the webhook and `ragQuery`. It:

1. Loads or creates a `ConversationState` row (the conversation's short-term memory — active flow, cart items, last intent)
2. Resolves the customer by phone (creates a `Customer` record if missing)
3. Loads the last 5 messages as context
4. Detects intent via LLM (faq, booking, order, waitlist, status, escalation, greeting, out_of_scope)
5. Routes to a handler — for Phase 1A, the FAQ handler (existing ragQuery) is fully wired; booking/order/waitlist handlers return a "coming soon" message and trigger escalation (real flows in Phases 2/3/4)
6. Saves the response + updates the ConversationState
7. Injects R1's persona into the industry prompt via the existing `activeEmployeeRoles` hook

After this phase, when a customer messages a business on WhatsApp, R1 is who they're talking to. R1 answers FAQs (via RAG), greets returning customers by name, and recognizes booking/order/waitlist intents (escalating them to the owner for now). The ConversationState persists across turns so "I want 2kg jeera rice" followed by "and 1kg toor dal" can later (Phase 3) add to the same cart.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **R1 Plan §0** — Executive summary (R1 IS the chatbot, hybrid AI+Rules pattern)
2. **R1 Plan §1** — Current state assessment (what exists, what's broken, the core architecture problem)
3. **R1 Plan §2** — Vision (R1 is the 24/7 AI front desk)
4. **R1 Plan §3** — Architecture (the unified R1 architecture with Conversation Manager)
5. **R1 Plan §4.7** — Customer Identification (phone → Customer, returning greeting, history in context)
6. **R1 Plan §6** — Data Model Changes (ConversationState, AiReminderLog, AiEscalationLog)
7. **`/home/z/my-project/src/lib/whatsapp-service.ts`** lines 675-1170 — `receiveMessage` flow (the function you'll modify)
8. **`/home/z/my-project/src/lib/ai.ts`** line 690 — `ragQuery` signature (you'll add a `conversationContext` param in Phase 1B; for Phase 1A just pass `history`)
9. **`/home/z/my-project/src/lib/ai-employee/configs.ts`** lines 47-85 — R1 config (persona, tools, autonomy, triggers)
10. **`/home/z/my-project/src/lib/industry-prompts.ts`** line 292 — `buildFullSystemPrompt` (note the `activeEmployeeRoles?: string[]` parameter at line 303 — this is the existing hook for AI-Employee-aware prompts)
11. **`/home/z/my-project/prisma/schema.prisma`** lines 873, 931, 5940, 6311, 6175 — Conversation, Message, Customer, AiEmployeeRoleConfig, AiActionProposal models
12. **`/home/z/my-project/src/lib/ai.ts`** lines 1758, 1785 — `simpleChat`, `simpleChatStream` (use `simpleChat` for intent detection — single LLM call, no streaming)
13. **`/home/z/my-project/src/lib/rich-response.ts`** line 58 — `RichResponse` interface (you'll build RichResponse objects in the conversation manager)
14. **`/home/z/my-project/src/lib/whatsapp-channel-adapter.ts`** — `richResponseToWhatsApp` (already handles all 6 RichBlock types — don't reinvent)

---

## PREREQUISITES

```bash
cd /home/z/my-project
git pull
bun run lint           # must pass with 0 errors
bun run db:push        # ensure schema is in sync
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/  # dev server running
# Verify the WhatsApp webhook is wired (dev mode):
bun tests/whatsapp-webhook.test.ts 2>/dev/null || echo "whatsapp test not found — check tests/ dir"
```

**Existing infrastructure you MUST NOT touch** (only consume):
- `src/lib/ai.ts:ragQuery` — call as-is for the FAQ handler
- `src/lib/whatsapp-service.ts:sendRichResponse` — call as-is for the output channel
- `src/lib/whatsapp-service.ts:sendMessage` — call as-is for plain text
- `src/lib/industry-prompts.ts:buildFullSystemPrompt` — call as-is with `activeEmployeeRoles` populated
- `src/lib/ai-employee/configs.ts` — read R1 config; don't modify

---

## STEP 1 — New Prisma Models

Add to `prisma/schema.prisma` (after the existing `AiActionProposal` model, ~line 6175):

### 1.1 ConversationState model

```prisma
model ConversationState {
  id              String   @id @default(cuid())
  conversationId  String  @unique
  tenantId        String
  customerPhone   String
  customerId      String?  // FK to Customer.id (optional — set when customer is resolved)
  activeFlow      String?  // "booking" | "order" | "waitlist" | "support" | "escalation" | null
  flowData        String?  // JSON: flow-specific state (selected slot, cart items, etc.)
  cartItemsJson   String?  // JSON: [{listingId, title, quantity, unitPrice, lineTotal}]
  lastIntent      String?  // "faq" | "booking" | "order" | "waitlist" | "status" | "escalation" | "greeting" | "out_of_scope"
  confidenceScore Float?   // last RAG groundedness score OR intent confidence
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  conversation   Conversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  customer       Customer?   @relation(fields: [customerId], references: [id], onDelete: SetNull)

  @@index([conversationId])
  @@index([tenantId, customerPhone])
  @@index([tenantId, lastIntent])
}
```

### 1.2 AiReminderLog model (schema-only — service built in Phase 2)

```prisma
model AiReminderLog {
  id              String   @id @default(cuid())
  tenantId        String
  appointmentId  String?
  customerPhone   String
  reminderType    String   // "appointment_24h" | "appointment_2h" | "waitlist_slot_open" | "order_confirmation" | "no_show_warning"
  sentAt          DateTime @default(now())
  status          String   @default("sent") // sent | failed | delivered
  messageId       String?  // WhatsApp message ID
  responseAction  String?  // "confirmed" | "rescheduled" | "cancelled" | "expired" | null
  responseAt      DateTime?

  @@index([tenantId, sentAt])
  @@index([appointmentId])
  @@index([customerPhone, reminderType])
}
```

### 1.3 AiEscalationLog model (schema-only — service built in Phase 1B)

```prisma
model AiEscalationLog {
  id              String   @id @default(cuid())
  tenantId        String
  conversationId  String
  customerPhone   String
  customerMessage String   // the message that triggered escalation
  aiConfidence    Float    // RAG groundedness score OR intent confidence
  triggerReason   String   // "low_confidence" | "explicit_request" | "unsupported_flow" | "out_of_scope"
  ticketId        String?  // FK to Ticket.id
  ownerNotifiedAt DateTime?
  ownerRespondedAt DateTime?
  ownerResponse   String?
  resolvedAt      DateTime?
  status          String   @default("open") // open | owner_notified | owner_responded | resolved | expired
  createdAt       DateTime @default(now())

  @@index([tenantId, status])
  @@index([conversationId])
  @@index([customerPhone])
}
```

### 1.4 Extend Conversation model (add relation to ConversationState)

In `prisma/schema.prisma` at the `Conversation` model (~line 873), add:

```prisma
  // ... existing fields ...
  conversationState    ConversationState?   // 1:1 — the R1 conversation state
```

### 1.5 Extend AiEmployeeRoleConfig model (add per-tenant override fields — used in Phase 5)

In `prisma/schema.prisma` at the `AiEmployeeRoleConfig` model (~line 6311), add:

```prisma
  // ... existing fields (id, tenantId, roleId, roleName, isActive, autonomyTier, monthlyFee, config) ...
  commandTemplateOverride  String?  // per-tenant override of the R1 command template (Phase 5 admin)
  personaOverride          String?  // per-tenant override of the R1 persona (Phase 5 admin)
  preferredLanguage       String?  // "en" | "hi" | "hinglish" | "ta" | "te" | "kn" | "ml" | "bn" | "mr" | "gu" | "pa" | "or" | "as" | "ur" | "auto"
```

### 1.6 Run migration

```bash
bun run db:push
# Verify the 3 new models + 2 extensions:
bun -e "const {db} = require('./src/lib/db'); db.conversationState.count().then(c => console.log('ConversationState:', c)).finally(() => process.exit(0))"
```

---

## STEP 2 — Create the R1 Receptionist Module

Create a new directory: `src/lib/r1-receptionist/`

### 2.1 `src/lib/r1-receptionist/types.ts`

Define the shared types:

```ts
// Intent labels — Phase 1A supports these; Phase 2/3/4 wire the actual flows
export type R1Intent =
  | "faq"                // answer from knowledge base via ragQuery
  | "booking"            // book an appointment (salon/clinic/coaching) — Phase 2
  | "order"              // place an order (ASSET) — Phase 3
  | "waitlist"           // join waitlist — Phase 4
  | "status_check"       // check order/appointment status — Phase 3
  | "escalation"         // customer explicitly asks for human
  | "greeting"           // "hi", "hello" — return the welcome message
  | "out_of_scope";      // competitor question, off-topic — polite refusal

export interface IntentDetectionResult {
  intent: R1Intent;
  confidence: number;     // 0.0 - 1.0
  reasoning: string;      // LLM's explanation for the choice (for debugging)
  extractedEntities?: {   // pre-extracted for Phase 2/3 (don't parse again later)
    requestedDate?: string;       // ISO date or "tomorrow", "today", "monday"
    requestedTime?: string;       // "3pm", "15:00", "afternoon"
    requestedService?: string;   // "haircut", "consultation", "jeera rice"
    requestedQuantity?: number;
    requestedUnit?: string;       // "kg", "liter", "piece"
  };
}

export interface ResolvedCustomer {
  customer: any;          // Prisma Customer row
  isNew: boolean;
  greeting: string;       // "Welcome back, Ramesh!" or "Hi! I'm R1, the AI assistant for Sharma Kirana."
}

export interface ConversationContext {
  conversationId: string;
  tenantId: string;
  customerPhone: string;
  customer?: any;
  recentMessages: { role: string; content: string }[];  // last 5
  activeFlow: string | null;
  flowData: any | null;
  cartItems: any[] | null;
  lastIntent: R1Intent | null;
  businessType: string;
  businessName: string;
}

export interface HandlerResult {
  response: any;          // RichResponse OR string
  escalated: boolean;     // true if escalated to owner
  escalationId?: string;  // AiEscalationLog.id if escalated
  updatedFlow?: string | null;
  updatedFlowData?: any;
  updatedCartItems?: any[];
  confidence?: number;
}

export interface HandleMessageParams {
  tenantId: string;
  conversationId: string;
  customerPhone: string;
  message: string;
  channel: "whatsapp" | "widget" | "instagram" | "demo";
  isInteractiveReply?: boolean;  // WhatsApp list_reply / button_reply
  interactiveReplyId?: string;   // the id of the selected list row or button
  mediaType?: "text" | "image" | "audio" | "document" | "location" | "button" | "interactive";
}
```

### 2.2 `src/lib/r1-receptionist/customer-resolver.ts`

```ts
import { db } from "@/lib/db";

export async function resolveCustomer(params: {
  tenantId: string;
  phone: string;
  name?: string;
}): Promise<ResolvedCustomer> {
  // Find by phone — customers are scoped per-tenant
  let customer = await db.customer.findFirst({
    where: { tenantId: params.tenantId, phone: params.phone },
  });

  const isNew = !customer;
  if (!customer) {
    // Create a new Customer record. customerHash = sha256(tenantId + phone)
    // Use the same hashing pattern as Conversation.customerIdentifierHash
    const crypto = await import("crypto");
    const customerHash = crypto
      .createHash("sha256")
      .update(`${params.tenantId}:${params.phone}`)
      .digest("hex");
    customer = await db.customer.create({
      data: {
        tenantId: params.tenantId,
        name: params.name || params.phone,  // default to phone if no name
        phone: params.phone,
        customerHash,
        segment: "new",  // first-time
        firstVisitAt: new Date(),
        lastVisitAt: new Date(),
        visitCount: 1,
        isOptedIn: true,  // opted in by virtue of messaging
      },
    });
  } else {
    // Update lastVisitAt + visitCount
    await db.customer.update({
      where: { id: customer.id },
      data: {
        lastVisitAt: new Date(),
        visitCount: { increment: 1 },
      },
    });
  }

  // Greeting logic
  const greeting = isNew
    ? `Hi! I'm R1, the AI assistant for ${params.tenantId}. How can I help you today?`
    : `Welcome back, ${customer.name || "there"}! How can I help you today?`;
  // NOTE: For Phase 1A, the business name comes from the tenant — pass it through.
  // The greeting above is a placeholder; the actual greeting uses tenant.name.
  // The conversation-manager will inject the real business name when building the RichResponse.

  return { customer, isNew, greeting };
}
```

**Critical:** Replace the placeholder tenantId in the greeting with the actual `tenant.name` in the conversation-manager (step 2.4). The customer-resolver should return a `name: string | null` field and let the conversation-manager compose the greeting.

Refactor to:

```ts
export async function resolveCustomer(params: {
  tenantId: string;
  phone: string;
  name?: string;
}): Promise<{ customer: any; isNew: boolean; name: string | null }> {
  // ... (as above) ...
  return { customer, isNew, name: customer.name };
}
```

### 2.3 `src/lib/r1-receptionist/intent-detector.ts`

```ts
import { simpleChat } from "@/lib/ai";

const INTENT_SYSTEM_PROMPT = `You are an intent classifier for an AI receptionist on WhatsApp.
Classify the customer's message into exactly one of these intents:

- faq: A general question about the business (hours, location, services, prices, products, policies)
- booking: Wants to book/reschedule/cancel an appointment (salon/clinic/coaching). Includes "book", "appointment", "slot", "tomorrow 3pm", "schedule".
- order: Wants to order products (kirana/restaurant/pharmacy/electronics). Includes "I want", "I need", "send me", "do you have", "order", "2kg", "1 liter".
- waitlist: Asks about availability when full OR explicitly wants to join a waitlist. Includes "any slots", "waitlist", "fully booked", "waiting".
- status_check: Asks about an existing order or appointment status. Includes "where is my order", "track", "status", "my appointment".
- escalation: Explicitly asks for a human/manager/owner. Includes "human", "manager", "owner", "agent", "talk to someone", "real person".
- greeting: A simple greeting with no other intent. Includes "hi", "hello", "namaste", "hey".
- out_of_scope: Off-topic, competitor questions, or anything not in scope for this business.

Also extract entities if present:
- requestedDate: ISO date if mentioned, or "today"/"tomorrow"/"monday"/"next week" if relative
- requestedTime: "3pm", "15:00", "morning", "afternoon", "evening"
- requestedService: the service or product name ("haircut", "jeera rice", "consultation")
- requestedQuantity: a number
- requestedUnit: "kg", "liter", "piece", "box", "dozen"

Respond as JSON only, no prose:
{"intent": "<one of the 8>", "confidence": <0.0-1.0>, "reasoning": "<one sentence>", "extractedEntities": {...}}

If you're unsure between two intents, pick the one with higher confidence and explain in reasoning.`;

export async function detectIntent(params: {
  tenantId: string;
  message: string;
  history: { role: string; content: string }[];
  businessType: string;
  activeFlow: string | null;
}): Promise<IntentDetectionResult> {
  // If we're already in an active flow, bias the detection toward continuing that flow.
  // E.g. if activeFlow = "booking" and the message is "yes" or "3:30 PM", it's a booking continuation.
  if (params.activeFlow) {
    return detectIntentInFlow(params);
  }

  const historyText = params.history
    .slice(-5)
    .map((m) => `${m.role}: ${m.content}`)
    .join("\n");

  const userPrompt = `Business type: ${params.businessType}
Customer message: ${params.message}
Recent conversation:
${historyText || "(no prior messages)"}

Classify the intent:`;

  const raw = await simpleChat(
    [
      { role: "system", content: INTENT_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    { temperature: 0.1, maxTokens: 200 }
  );

  try {
    const parsed = JSON.parse(raw);
    return {
      intent: parsed.intent as R1Intent,
      confidence: parsed.confidence,
      reasoning: parsed.reasoning,
      extractedEntities: parsed.extractedEntities,
    };
  } catch {
    // Fallback: treat as faq
    return {
      intent: "faq",
      confidence: 0.3,
      reasoning: `Failed to parse LLM response: ${raw.slice(0, 100)}`,
    };
  }
}

async function detectIntentInFlow(params: {
  message: string;
  activeFlow: string | null;
}): Promise<IntentDetectionResult> {
  // If the message is a clear "cancel" / "exit" / "stop" → return the original flow intent with low confidence
  // (the flow handler will treat it as a cancellation)
  const cancelKeywords = ["cancel", "stop", "exit", "never mind", "give up"];
  if (cancelKeywords.some((k) => params.message.toLowerCase().includes(k))) {
    return {
      intent: params.activeFlow as R1Intent,  // "booking" / "order" / "waitlist"
      confidence: 0.9,
      reasoning: `Customer cancelled the ${params.activeFlow} flow`,
      extractedEntities: { requestedService: "__cancel__" },
    };
  }
  // Otherwise return the active flow intent — the flow handler will process the message
  return {
    intent: params.activeFlow as R1Intent,
    confidence: 0.95,
    reasoning: `Continuing the active ${params.activeFlow} flow`,
  };
}
```

### 2.4 `src/lib/r1-receptionist/conversation-manager.ts` — the router

```ts
import { db } from "@/lib/db";
import { ragQuery } from "@/lib/ai";
import { sendRichResponse, sendMessage } from "@/lib/whatsapp-service";
import { resolveCustomer } from "./customer-resolver";
import { detectIntent } from "./intent-detector";
import type {
  HandleMessageParams,
  ConversationContext,
  HandlerResult,
  R1Intent,
} from "./types";

export async function handleCustomerMessage(
  params: HandleMessageParams
): Promise<{ responseSent: boolean; escalated: boolean; intent: R1Intent }> {
  // 1. Load or create ConversationState
  let state = await db.conversationState.findUnique({
    where: { conversationId: params.conversationId },
  });
  if (!state) {
    state = await db.conversationState.create({
      data: {
        conversationId: params.conversationId,
        tenantId: params.tenantId,
        customerPhone: params.customerPhone,
      },
    });
  }

  // 2. Load tenant + chatbot
  const tenant = await db.tenant.findUnique({ where: { id: params.tenantId } });
  if (!tenant) throw new Error(`Tenant ${params.tenantId} not found`);
  const chatbot = await db.chatbot.findFirst({
    where: { tenantId: params.tenantId, isActive: true },
  });
  if (!chatbot) throw new Error(`No active chatbot for tenant ${params.tenantId}`);

  // 3. Resolve customer (create if missing)
  const { customer, isNew, name } = await resolveCustomer({
    tenantId: params.tenantId,
    phone: params.customerPhone,
  });
  if (!state.customerId && customer) {
    state = await db.conversationState.update({
      where: { id: state.id },
      data: { customerId: customer.id },
    });
  }

  // 4. Load recent messages
  const recentMessages = await db.message.findMany({
    where: { conversationId: params.conversationId },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { role: true, content: true },
  });
  recentMessages.reverse();  // chronological order

  // 5. Build conversation context
  const ctx: ConversationContext = {
    conversationId: params.conversationId,
    tenantId: params.tenantId,
    customerPhone: params.customerPhone,
    customer,
    recentMessages: recentMessages.map((m) => ({ role: m.role, content: m.content })),
    activeFlow: state.activeFlow,
    flowData: state.flowData ? JSON.parse(state.flowData) : null,
    cartItems: state.cartItemsJson ? JSON.parse(state.cartItemsJson) : null,
    lastIntent: state.lastIntent as R1Intent | null,
    businessType: tenant.businessType,
    businessName: tenant.name,
  };

  // 6. Handle greeting intent — return early before LLM call if message is short
  // (saves a token)
  if (isGreeting(params.message)) {
    const greetingText = isNew
      ? `Hi! I'm R1, the AI assistant for ${tenant.name}. I can help you with: product info, bookings, orders, and more. What can I do for you?`
      : `Welcome back, ${name || "there"}! How can I help you today?`;
    await sendResponse(params, greetingText);
    await updateState(params.conversationId, {
      lastIntent: "greeting",
      confidenceScore: 1.0,
    });
    return { responseSent: true, escalated: false, intent: "greeting" };
  }

  // 7. Detect intent (skip LLM call if we're already in an active flow)
  const intentResult = await detectIntent({
    tenantId: params.tenantId,
    message: params.message,
    history: ctx.recentMessages,
    businessType: ctx.businessType,
    activeFlow: ctx.activeFlow,
  });

  // 8. Route to handler
  let handlerResult: HandlerResult;
  switch (intentResult.intent) {
    case "faq":
      handlerResult = await handleFaq(ctx, params, chatbot, tenant);
      break;
    case "booking":
      handlerResult = await handleBookingStub(ctx, params, intentResult);
      break;
    case "order":
      handlerResult = await handleOrderStub(ctx, params, intentResult);
      break;
    case "waitlist":
      handlerResult = await handleWaitlistStub(ctx, params, intentResult);
      break;
    case "status_check":
      handlerResult = await handleStatusStub(ctx, params, intentResult);
      break;
    case "escalation":
      handlerResult = await handleEscalationStub(ctx, params);
      break;
    case "greeting":
      // Already handled above, but just in case
      await sendResponse(params, isNew
        ? `Hi! I'm R1, the AI assistant for ${tenant.name}.`
        : `Welcome back, ${name || "there"}!`);
      handlerResult = { response: null, escalated: false };
      break;
    case "out_of_scope":
      handlerResult = await handleOutOfScope(ctx, params);
      break;
    default:
      handlerResult = await handleFaq(ctx, params, chatbot, tenant);
  }

  // 9. Send response (if handler didn't already)
  if (handlerResult.response && !handlerResult.escalated) {
    await sendResponse(params, handlerResult.response);
  }

  // 10. Update ConversationState
  await updateState(params.conversationId, {
    lastIntent: intentResult.intent,
    confidenceScore: intentResult.confidence,
    activeFlow: handlerResult.updatedFlow !== undefined ? handlerResult.updatedFlow : state.activeFlow,
    flowData: handlerResult.updatedFlowData !== undefined ? JSON.stringify(handlerResult.updatedFlowData) : state.flowData,
    cartItemsJson: handlerResult.updatedCartItems !== undefined ? JSON.stringify(handlerResult.updatedCartItems) : state.cartItemsJson,
  });

  return {
    responseSent: true,
    escalated: handlerResult.escalated,
    intent: intentResult.intent,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Handlers (booking/order/waitlist/escalation are stubs — real flows in Phases 2/3/4/1B)
// ───────────────────────────────────────────────────────────────────────────

async function handleFaq(
  ctx: ConversationContext,
  params: HandleMessageParams,
  chatbot: any,
  tenant: any
): Promise<HandlerResult> {
  // Get the tenant's plan (for query limit check)
  const plan = { queryLimit: 10000, tier: tenant.planTier };  // simplified

  // Load active AI Employee roles for persona injection
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId: params.tenantId, isActive: true },
    select: { roleId: true },
  });
  const activeEmployeeRoles = activeRoles.map((r) => r.roleId);

  // Call ragQuery — Phase 1A just passes history; Phase 1B adds conversationContext
  const result = await ragQuery({
    chatbot,
    tenantId: params.tenantId,
    message: params.message,
    plan,
    history: ctx.recentMessages,
    customerIdentifier: ctx.customer?.customerHash,
    businessName: ctx.businessName,
    businessType: ctx.businessType,
    channel: params.channel,
    richResponse: true,
    isAuthenticated: false,
    // NOTE: Phase 1B will add activeEmployeeRoles here via an industry-prompts.ts enhancement
  });

  return {
    response: result.richResponse || result.response,
    escalated: false,
    confidence: result.confidence,
  };
}

async function handleBookingStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // Phase 2 will implement the real booking flow. For now, return a friendly
  // "coming soon" message + escalate to the owner so the owner can handle the booking manually.
  const message = `I'd love to help you book an appointment! Our online booking flow is being upgraded. Let me connect you with ${ctx.businessName} — they'll be in touch shortly.`;
  return {
    response: message,
    escalated: true,
    escalationId: await createEscalationStub({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      confidence: intentResult.confidence,
      triggerReason: "unsupported_flow",
    }),
  };
}

async function handleOrderStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // Phase 3 will implement the real order flow.
  const message = `I'd love to help you place an order! Our online ordering flow is being upgraded. Let me connect you with ${ctx.businessName} — they'll be in touch shortly.`;
  return {
    response: message,
    escalated: true,
    escalationId: await createEscalationStub({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      confidence: intentResult.confidence,
      triggerReason: "unsupported_flow",
    }),
  };
}

async function handleWaitlistStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // Phase 4 will implement the real waitlist flow.
  const message = `I'd love to add you to the waitlist! Our waitlist flow is being upgraded. Let me connect you with ${ctx.businessName}.`;
  return {
    response: message,
    escalated: true,
    escalationId: await createEscalationStub({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      confidence: intentResult.confidence,
      triggerReason: "unsupported_flow",
    }),
  };
}

async function handleStatusStub(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // Phase 3 will look up the customer's last order/appointment.
  const message = `Let me check on that for you. I'll connect you with ${ctx.businessName} to get the latest status.`;
  return {
    response: message,
    escalated: true,
    escalationId: await createEscalationStub({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      confidence: intentResult.confidence,
      triggerReason: "unsupported_flow",
    }),
  };
}

async function handleEscalationStub(
  ctx: ConversationContext,
  params: HandleMessageParams
): Promise<HandlerResult> {
  // Phase 1B will implement the real escalation (create Ticket + notify owner).
  // For Phase 1A, return a simple "let me connect you" message.
  const message = `I'll connect you with ${ctx.businessName} right away. They'll be in touch shortly.`;
  return {
    response: message,
    escalated: true,
    escalationId: await createEscalationStub({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      confidence: 0.0,
      triggerReason: "explicit_request",
    }),
  };
}

async function handleOutOfScope(
  ctx: ConversationContext,
  params: HandleMessageParams
): Promise<HandlerResult> {
  const message = `I can only help with ${ctx.businessName}'s products and services. Is there something I can help you with?`;
  return { response: message, escalated: false };
}

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

function isGreeting(message: string): boolean {
  const greetings = ["hi", "hello", "hey", "namaste", "namaskar", "hola", "yo", "hii", "hyy"];
  const cleaned = message.toLowerCase().trim().replace(/[!.?,]/g, "");
  return greetings.includes(cleaned) || (cleaned.length <= 10 && greetings.some((g) => cleaned.startsWith(g)));
}

async function sendResponse(
  params: HandleMessageParams,
  response: any
): Promise<void> {
  if (typeof response === "string") {
    await sendMessage(params.customerPhone, response);
  } else {
    // RichResponse object
    await sendRichResponse(params.customerPhone, response, params.tenantId);
  }
}

async function updateState(
  conversationId: string,
  patch: Partial<{
    lastIntent: string;
    confidenceScore: number;
    activeFlow: string | null;
    flowData: string | null;
    cartItemsJson: string | null;
  }>
): Promise<void> {
  await db.conversationState.update({
    where: { conversationId },
    data: patch,
  });
}

// Phase 1A stub for escalation — just creates the AiEscalationLog row.
// Phase 1B will replace this with the real escalation service (create Ticket + notify owner).
async function createEscalationStub(params: {
  tenantId: string;
  conversationId: string;
  customerPhone: string;
  customerMessage: string;
  confidence: number;
  triggerReason: string;
}): Promise<string> {
  const log = await db.aiEscalationLog.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      customerPhone: params.customerPhone,
      customerMessage: params.customerMessage,
      aiConfidence: params.confidence,
      triggerReason: params.triggerReason,
      status: "open",
    },
  });
  return log.id;
}
```

---

## STEP 3 — Rewire the WhatsApp Webhook

Modify `src/lib/whatsapp-service.ts:receiveMessage` (line 675) to route through R1.

**Current flow (lines 1014-1170):**
1. Persist user message (line ~960)
2. Run `ai-agent-service.runLifecycleForCustomerMessage` (line 1014)
3. If lifecycle allows: call `ragQuery` (line 1046)
4. Persist assistant message (line 1065)
5. Update conversation aggregates (line ~1100)
6. `safeSend` the response (line 1122)

**New flow:** Replace steps 3-6 with a call to `handleCustomerMessage`. The `handleCustomerMessage` function returns the response (already sent via WhatsApp). The webhook then persists the assistant message from the handler's response.

**Minimal change:** Insert a single conditional call between step 2 (lifecycle) and step 3 (RAG). If R1 is active for this tenant, call `handleCustomerMessage` and skip the RAG call. If R1 is NOT active, fall through to the existing RAG call (backward compatibility — non-R1 tenants keep working).

```ts
// In src/lib/whatsapp-service.ts, around line 1046 (replace the ragQuery call):

// NEW: Check if R1 is active for this tenant
const r1Active = await db.aiEmployeeRoleConfig.findFirst({
  where: { tenantId, roleId: "R1", isActive: true },
});

if (r1Active) {
  // Route through R1 Conversation Manager
  const r1Result = await handleCustomerMessage({
    tenantId,
    conversationId,
    customerPhone: phone,
    message: userText,
    channel: "whatsapp",
    isInteractiveReply: message.type === "interactive",
    interactiveReplyId:
      message.type === "interactive"
        ? message.interactive?.list_reply?.id || message.interactive?.button_reply?.id
        : undefined,
    mediaType: message.type,
  });

  // Persist assistant message placeholder (R1 already sent the actual response)
  // The R1 response was sent via sendResponse inside handleCustomerMessage.
  // For audit purposes, we still record that an assistant message was generated.
  await db.message.create({
    data: {
      conversationId,
      role: "assistant",
      content: `[R1 handled — intent: ${r1Result.intent}, escalated: ${r1Result.escalated}]`,
      modelUsed: "r1-conversation-manager",
    },
  });

  // Update conversation aggregates
  await db.conversation.update({
    where: { id: conversationId },
    data: {
      lastMessageAt: new Date(),
      messageCount: { increment: 2 },
      escalated: r1Result.escalated,
    },
  });
  await db.tenant.update({
    where: { id: tenantId },
    data: { queryCountMonth: { increment: 1 } },
  });

  return {
    processed: true,
    tenantId,
    chatbotId: chatbot.id,
    conversationId,
    customerPhone: phone,
    responseSent: r1Result.responseSent,
    dev: process.env.NODE_ENV !== "production",
  };
}

// Existing ragQuery flow continues here (for non-R1 tenants)
const result = await ragQuery({ ... });  // unchanged
```

**Add the import at the top of `whatsapp-service.ts`:**
```ts
import { handleCustomerMessage } from "./r1-receptionist/conversation-manager";
```

**Critical:** Keep ALL the existing logic for:
- Image/audio/document/location handling (lines 781-940) — R1 receives the extracted text just like the old flow
- Conversation lookup/create (line 940) — R1 uses the conversationId
- User message persistence (line ~960) — R1 needs the user message in `db.message` for `recentMessages`
- Event emission (line 977) — keep `conversation.created` + `message.created`
- Lifecycle (line 1014) — keep `runLifecycleForCustomerMessage` (it's the AI agent service wrapper)
- Opt-out detection — keep at the end

The ONLY thing you're replacing is the RAG call (line 1046) and the safe-send routing (line 1122-1170). R1 sends its own response via `sendResponse` inside `handleCustomerMessage`.

---

## STEP 4 — Inject R1 Persona into the Industry Prompt (Optional Enhancement)

In `src/lib/whatsapp-service.ts`, before the existing `buildFullSystemPrompt` call (or wherever the system prompt is built for ragQuery — search for `buildFullSystemPrompt` in the codebase), populate `activeEmployeeRoles` from `db.aiEmployeeRoleConfig.findMany`.

This is the existing hook (audit point #10) — `buildFullSystemPrompt(chatbot, businessName, businessType, context, plan, { activeEmployeeRoles, ... })`.

For Phase 1A, this is a minor enhancement — the main R1 personality comes from the conversation-manager's greeting + response composition. Phase 5 will add per-tenant persona overrides via `AiEmployeeRoleConfig.personaOverride`.

If `buildFullSystemPrompt` is called inside ragQuery (it is — `ai.ts`), then Phase 1A can skip this step and rely on the existing `activeEmployeeRoles` hook being unused (it's optional). Phase 1B or Phase 5 will wire it.

---

## STEP 5 — Tests

Create `tests/r1-conversation-manager.test.ts`:

```ts
import { describe, test, expect, beforeAll } from "bun:test";
import { db } from "../src/lib/db";
import { handleCustomerMessage } from "../src/lib/r1-receptionist/conversation-manager";
import { detectIntent } from "../src/lib/r1-receptionist/intent-detector";
import { resolveCustomer } from "../src/lib/r1-receptionist/customer-resolver";

// Use the test tenant — Sharma Kirana
const TEST_TENANT_ID = "sharma-kirana-test";  // adjust to match seed
const TEST_PHONE = "+919999999999";

describe("R1 Conversation Manager — Phase 1A", () => {
  let conversationId: string;

  beforeAll(async () => {
    // Create a test conversation
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: "test-hash",
        sessionId: `test_${Date.now()}`,
      },
    });
    conversationId = conversation.id;

    // Activate R1 for the test tenant
    await db.aiEmployeeRoleConfig.upsert({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
      update: { isActive: true },
      create: {
        tenantId: TEST_TENANT_ID,
        roleId: "R1",
        roleName: "Receptionist",
        isActive: true,
        autonomyTier: 1,
        monthlyFee: 999,
      },
    });
  });

  test("resolveCustomer creates a new customer on first message", async () => {
    const result = await resolveCustomer({
      tenantId: TEST_TENANT_ID,
      phone: "+919999900001",
    });
    expect(result.isNew).toBe(true);
    expect(result.customer.phone).toBe("+919999900001");
    expect(result.customer.segment).toBe("new");
  });

  test("resolveCustomer returns existing customer on subsequent messages", async () => {
    await resolveCustomer({ tenantId: TEST_TENANT_ID, phone: "+919999900002" });
    const result = await resolveCustomer({
      tenantId: TEST_TENANT_ID,
      phone: "+919999900002",
    });
    expect(result.isNew).toBe(false);
    expect(result.customer.phone).toBe("+919999900002");
  });

  test("detectIntent classifies 'what are your hours?' as faq", async () => {
    const result = await detectIntent({
      tenantId: TEST_TENANT_ID,
      message: "What are your hours?",
      history: [],
      businessType: "retail",
      activeFlow: null,
    });
    expect(["faq", "greeting", "out_of_scope"]).toContain(result.intent);
    expect(result.confidence).toBeGreaterThan(0.5);
  });

  test("detectIntent classifies 'book haircut tomorrow 3pm' as booking", async () => {
    const result = await detectIntent({
      tenantId: TEST_TENANT_ID,
      message: "Book a haircut for tomorrow 3pm",
      history: [],
      businessType: "salon",
      activeFlow: null,
    });
    expect(result.intent).toBe("booking");
    expect(result.extractedEntities?.requestedService).toBeTruthy();
  });

  test("detectIntent classifies 'I want 2kg jeera rice' as order", async () => {
    const result = await detectIntent({
      tenantId: TEST_TENANT_ID,
      message: "I want 2kg jeera rice and 1kg toor dal",
      history: [],
      businessType: "retail",
      activeFlow: null,
    });
    expect(result.intent).toBe("order");
    expect(result.extractedEntities?.requestedQuantity).toBe(2);
    expect(result.extractedEntities?.requestedUnit).toBe("kg");
  });

  test("detectIntent classifies 'talk to human' as escalation", async () => {
    const result = await detectIntent({
      tenantId: TEST_TENANT_ID,
      message: "I want to talk to a human",
      history: [],
      businessType: "retail",
      activeFlow: null,
    });
    expect(result.intent).toBe("escalation");
  });

  test("detectIntent classifies 'hi' as greeting", async () => {
    const result = await detectIntent({
      tenantId: TEST_TENANT_ID,
      message: "hi",
      history: [],
      businessType: "retail",
      activeFlow: null,
    });
    // "hi" might be classified as greeting OR faq depending on the LLM — accept either
    expect(["greeting", "faq"]).toContain(result.intent);
  });

  test("handleCustomerMessage creates ConversationState on first call", async () => {
    // Use a fresh conversation
    const conv = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-hash-${Date.now()}`,
        sessionId: `test_state_${Date.now()}`,
      },
    });
    // Persist a user message first (handleCustomerMessage expects recentMessages to be loaded from db)
    await db.message.create({
      data: { conversationId: conv.id, role: "user", content: "hi" },
    });
    const result = await handleCustomerMessage({
      tenantId: TEST_TENANT_ID,
      conversationId: conv.id,
      customerPhone: "+919999900003",
      message: "hi",
      channel: "whatsapp",
    });
    expect(result.responseSent).toBe(true);

    const state = await db.conversationState.findUnique({
      where: { conversationId: conv.id },
    });
    expect(state).toBeTruthy();
    expect(state!.customerPhone).toBe("+919999900003");
    expect(state!.lastIntent).toBe("greeting");
  });

  test("handleCustomerMessage routes booking intent to escalation stub", async () => {
    const conv = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-booking-${Date.now()}`,
        sessionId: `test_booking_${Date.now()}`,
      },
    });
    await db.message.create({
      data: { conversationId: conv.id, role: "user", content: "book haircut tomorrow 3pm" },
    });
    const result = await handleCustomerMessage({
      tenantId: TEST_TENANT_ID,
      conversationId: conv.id,
      customerPhone: "+919999900004",
      message: "book haircut tomorrow 3pm",
      channel: "whatsapp",
    });
    expect(result.escalated).toBe(true);
    expect(result.intent).toBe("booking");

    const escalation = await db.aiEscalationLog.findFirst({
      where: { conversationId: conv.id },
    });
    expect(escalation).toBeTruthy();
    expect(escalation!.triggerReason).toBe("unsupported_flow");
  });

  test("ConversationState persists across turns (lastIntent updates)", async () => {
    const conv = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-persist-${Date.now()}`,
        sessionId: `test_persist_${Date.now()}`,
      },
    });
    await db.message.create({
      data: { conversationId: conv.id, role: "user", content: "hi" },
    });
    await handleCustomerMessage({
      tenantId: TEST_TENANT_ID,
      conversationId: conv.id,
      customerPhone: "+919999900005",
      message: "hi",
      channel: "whatsapp",
    });
    await db.message.create({
      data: { conversationId: conv.id, role: "user", content: "what are your hours?" },
    });
    await handleCustomerMessage({
      tenantId: TEST_TENANT_ID,
      conversationId: conv.id,
      customerPhone: "+919999900005",
      message: "what are your hours?",
      channel: "whatsapp",
    });

    const state = await db.conversationState.findUnique({
      where: { conversationId: conv.id },
    });
    expect(state).toBeTruthy();
    expect(state!.lastIntent).not.toBe("greeting");  // should have updated
  });

  test("AiEmployeeRoleConfig extended fields exist (commandTemplateOverride, personaOverride, preferredLanguage)", async () => {
    const config = await db.aiEmployeeRoleConfig.upsert({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
      update: {
        commandTemplateOverride: "Custom command for R1",
        personaOverride: "Custom persona for R1",
        preferredLanguage: "hinglish",
      },
      create: {
        tenantId: TEST_TENANT_ID,
        roleId: "R1",
        roleName: "Receptionist",
        commandTemplateOverride: "Custom command for R1",
        personaOverride: "Custom persona for R1",
        preferredLanguage: "hinglish",
      },
    });
    expect(config.commandTemplateOverride).toBe("Custom command for R1");
    expect(config.personaOverride).toBe("Custom persona for R1");
    expect(config.preferredLanguage).toBe("hinglish");
  });
});
```

Total: ~12 tests, ~38 assertions (some tests have multiple `expect` calls).

---

## STEP 6 — Acceptance Criteria

After implementation, verify:

1. **Schema migration succeeds:** `bun run db:push` completes without errors. `ConversationState`, `AiReminderLog`, `AiEscalationLog` tables exist in SQLite. `Conversation.conversationState` and `AiEmployeeRoleConfig.commandTemplateOverride/personaOverride/preferredLanguage` columns exist.

2. **Tests pass:** `bun tests/r1-conversation-manager.test.ts` — all 12 tests pass, ~38 assertions.

3. **Existing tests still pass:** `bun tests/ai-employee-*.test.ts` — all 22 existing AI Employee tests still pass (no regression).

4. **WhatsApp webhook works for R1 tenants:**
   - Activate R1 for Sharma Kirana: `bun -e "const {db} = require('./src/lib/db'); db.aiEmployeeRoleConfig.upsert({where:{tenantId_roleId:{tenantId:'sharma-kirana',roleId:'R1'}},update:{isActive:true},create:{tenantId:'sharma-kirana',roleId:'R1',roleName:'Receptionist',isActive:true,autonomyTier:1,monthlyFee:999}}).then(()=>console.log('activated')).finally(()=>process.exit(0))"`
   - Send a test WhatsApp message via the dev webhook (POST to `/api/v1/whatsapp/webhook` with a synthetic payload):
     ```bash
     curl -X POST http://localhost:3000/api/v1/whatsapp/webhook \
       -H "Content-Type: application/json" \
       -d '{"entry":[{"changes":[{"value":{"phone_number_id":"test","messages":[{"type":"text","text":{"body":"hi"},"from":"+919999900099"}]}}]}]}'
     ```
   - Verify a ConversationState row was created for the conversation.
   - Verify an assistant message was persisted with `modelUsed: "r1-conversation-manager"`.
   - Verify (in dev mode) the synthetic response was returned.

5. **Lint passes:** `bun run lint` — 0 errors.

6. **Agent Browser verification:** Open the merchant dashboard for Sharma Kirana. Verify no errors in the console. (The R1 dashboard UI comes in Phase 5 — for now, just verify the dashboard still loads.)

---

## CRITICAL — Do Not

1. **Do NOT modify `ragQuery` signature in Phase 1A.** Phase 1B will add the `conversationContext` param. For Phase 1A, pass `history` only (existing param).

2. **Do NOT touch `src/lib/ai-employee/configs.ts`.** Read R1's config; don't modify it. The config is the canonical definition of R1's persona/tools/autonomy/triggers.

3. **Do NOT touch `src/lib/ai-employee/employee-loop.ts`.** The proactive tick system is separate from the real-time chatbot. Phase 4 will fix the proactive ticks; Phase 1A only touches the reactive chatbot.

4. **Do NOT touch `src/lib/copilot/`.** R1's reactive flow doesn't use the Copilot planner. The Copilot is the proactive loop's planner. (Phase 2 may add `salon.list_upcoming_appointments` as a Copilot tool, but that's Phase 4's job per the master README.)

5. **Do NOT break non-R1 tenants.** The webhook rewire must check `r1Active` and fall through to the existing ragQuery flow for tenants where R1 is NOT active. Run `bun tests/whatsapp-webhook.test.ts` (if it exists) to confirm backward compat.

6. **Do NOT send actual WhatsApp messages in dev mode.** `sendRichResponse` and `sendMessage` already handle dev mode (return synthetic `dev_msg_*` IDs) — don't add additional dev-mode branching in R1 code.

7. **Do NOT persist the full R1 response in `db.message`.** The R1 response is sent via `sendResponse` inside `handleCustomerMessage`. The webhook persists a placeholder `[R1 handled — intent: X, escalated: Y]` for audit. Phase 1B may persist the actual response — for Phase 1A, keep it simple.

8. **Do NOT skip the LLM intent detection call for short messages.** Even "hi" should go through `detectIntent` (unless `isGreeting` catches it first — that's a token-saving optimization). The LLM intent detection is the source of truth.

9. **Do NOT create the AiEscalationLog with `ownerNotifiedAt` set.** Phase 1A only creates the log row with `status: "open"`. Phase 1B will add the owner notification (creating a Ticket + sending WhatsApp to owner).

---

## NEXT PHASE HANDOFF

Phase 1B (RAG Enhancements + Escalation) depends on:
- The `ConversationState` model (created in 1A) — Phase 1B reads/writes `cartItemsJson`, `activeFlow`, `flowData`
- The `AiEscalationLog` model (created in 1A) — Phase 1B builds the real escalation service on top
- The `handleCustomerMessage` router (created in 1A) — Phase 1B enhances the FAQ handler with conversation context + replaces the escalation stub with the real service
- The `resolveCustomer` function (created in 1A) — Phase 1B uses the resolved customer's history (last 3 orders + last appointment) in the RAG context

Phase 1B will:
1. Enhance `ragQuery` with a `conversationContext` param (recent messages + customer + active flow + cart)
2. Build product catalog RAG (index AssetListings, fuzzy match title + tags + category)
3. Format RAG responses as RichResponse with `product_card` blocks + "Add to Cart" buttons
4. Build the real escalation service (create `Ticket` + notify owner via WhatsApp + route owner response back)
5. Replace the `createEscalationStub` in 1A with the real service
6. Add owner phone detection in `receiveMessage` (when sender = tenant owner phone, treat as owner response to an open escalation)

---

**END OF PHASE 1A PROMPT**
