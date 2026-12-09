# R1 Receptionist — Phase 1B Implementation Prompt
## RAG Enhancements + Escalation — Context Wiring + Product Catalog RAG + Confidence-Threshold Escalation + Owner Response Routing

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` — read sections 4.1, 4.6, 7.2, 7.7 before starting.
> **Source Audit:** Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` — read the audit's sections on ragQuery, WhatsApp outbound, AssetListing model, and Ticket model.
> **Previous worklog:** `grep -A 100 "Task ID: R1-PHASE-1A" /home/z/my-project/worklog.md` — Phase 1A created ConversationState + Conversation Manager + customer ID + intent detection + WhatsApp webhook wiring.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~32 test assertions.
> **Goal:** Enhance `ragQuery` with conversation context. Index AssetListings in the RAG pipeline so "do you have jeera rice?" retrieves the actual product. Build the real human escalation flow (create Ticket + notify owner via WhatsApp + route owner response back to customer). Replace the Phase 1A escalation stub with the real service.

---

## MISSION

Phase 1A wired R1's Conversation Manager into the WhatsApp webhook. R1 detects intent, resolves the customer, and routes to handlers. The FAQ handler calls `ragQuery` — but it passes only `history` (last 5 messages). The escalation flow is a stub: it creates an `AiEscalationLog` row but doesn't notify the owner or route the owner's response back to the customer.

This phase:

1. **Enhances `ragQuery`** with a structured `conversationContext` param — recent messages + customer info (returning customer, last 3 orders, last appointment) + active flow + cart items. This lets R1 answer "how much is it?" (referring to the product mentioned 2 messages ago).

2. **Builds product catalog RAG** — when a customer asks "do you have jeera rice?" or "what's the price of toor dal?", R1 searches the tenant's AssetListings (fuzzy match on title + tags + category) and includes the product info in the RAG context. The response is formatted as a RichResponse with a `product_card` block + an "Add to Cart" button (action: `add_to_cart:<listingId>` — wired in Phase 3).

3. **Builds the real escalation service** — when `ragQuery` groundedness < 0.6 (configurable) OR the customer explicitly asks for a human OR the intent is out_of_scope for R1's capabilities:
   - Create a `Ticket` (sourceType: "ai_agent", priority: "medium", tags: ["ai_escalation"])
   - Update the `AiEscalationLog` row with the ticketId + `ownerNotifiedAt`
   - Send a WhatsApp notification to the owner with the customer's question
   - When the owner replies (their WhatsApp reply comes back through the same webhook), route the response back to the customer + mark the escalation as resolved

4. **Detects owner messages** in `receiveMessage` — when the sender's phone matches the tenant's owner phone, treat it as an owner response to the most recent open `AiEscalationLog` (rather than a new customer conversation).

After this phase, R1 can:
- Answer FAQs with conversation context ("how much is it?" → references the prior product)
- Look up products from the catalog ("do you have jeera rice?" → product card)
- Escalate to the owner when it can't answer (owner gets WhatsApp notification)
- Route the owner's response back to the customer (seamless handoff)

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **R1 Plan §4.1** — FAQ Answering enhancements (conversation context, industry-specific prompts, product catalog RAG, rich response formatting, fallback to human)
2. **R1 Plan §4.6** — Human Escalation (confidence threshold, ticket creation, owner notification, owner response routing, escalation tracking)
3. **R1 Plan §7.2** — RAG Pipeline integration points
4. **R1 Plan §7.7** — Support Ticket System integration
5. **Phase 1A worklog** — `grep -A 100 "Task ID: R1-PHASE-1A" /home/z/my-project/worklog.md` (the foundation you're building on)
6. **`/home/z/my-project/src/lib/ai.ts`** lines 690-1000 — `ragQuery` full implementation (pipeline stages 0a-8). Pay attention to stage 5 (LLM call) and stage 6 (groundedness check via `checkResponseGroundedness` from `industry-prompts.ts`).
7. **`/home/z/my-project/src/lib/industry-prompts.ts`** lines 387, 455 — `checkResponseGroundedness`, `truncateResponse`
8. **`/home/z/my-project/src/lib/rich-response.ts`** — `RichResponse` interface + `RichBlock` types (carousel, product_card, image, buttons, list, offer)
9. **`/home/z/my-project/src/lib/whatsapp-service.ts`** lines 470, 566 — `sendRichResponse`, `advanceRecipientStatus` (you'll use `sendRichResponse` to send product cards + escalation notifications)
10. **`/home/z/my-project/prisma/schema.prisma`** lines 7187, 7920 — `Ticket` model (for escalation), `AssetListing` model (for product catalog RAG)
11. **`/home/z/my-project/src/lib/r1-receptionist/conversation-manager.ts`** (from Phase 1A) — the `handleFaq` + `createEscalationStub` functions you'll replace
12. **`/home/z/my-project/src/lib/whatsapp-service.ts:receiveMessage`** lines 675-1170 — Phase 1A rewired this to route through R1; you'll add owner-phone detection

---

## PREREQUISITES

```bash
cd /home/z/my-project
git pull
bun run lint           # must pass with 0 errors
bun run db:push        # ensure Phase 1A schema is in sync
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/  # dev server running
# Phase 1A tests must pass:
bun tests/r1-conversation-manager.test.ts
```

---

## STEP 1 — Enhance `ragQuery` with Conversation Context

Modify `src/lib/ai.ts:ragQuery` signature (line 690):

**Add a new param:**
```ts
export async function ragQuery(params: {
  chatbot: Chatbot
  tenantId: string
  message: string
  plan: PlanConfig
  history?: { role: string; content: string }[]   // unchanged
  customerIdentifier?: string                      // unchanged
  businessName?: string                            // unchanged
  businessType?: string                             // unchanged
  channel?: string                                  // unchanged
  conversationId?: string | null                    // unchanged
  sessionId?: string | null                         // unchanged
  streaming?: boolean                               // unchanged
  onToken?: (chunk: string) => void                // unchanged
  richResponse?: boolean                            // unchanged
  isAuthenticated?: boolean                         // unchanged
  // NEW (Phase 1B):
  conversationContext?: {
    customer?: { name?: string; segment?: string; lastOrderAt?: Date | null; lifetimeValue?: number }
    activeFlow?: string | null
    cartItems?: { listingId: string; title: string; quantity: number; unitPrice: number }[]
    customerOrders?: { orderNumber: string; status: string; placedAt: Date; totalAmount: number }[]  // last 3
    customerAppointments?: { identifier: string; scheduledAt: Date; status: string; serviceName?: string }[]  // last 1
  }
  activeEmployeeRoles?: string[]                    // inject R1 persona into industry prompt
}): Promise<RAGResult>
```

**Wire `conversationContext` into the LLM call (stage 5):**

In the LLM messages array, before the user message, inject a `system` message:

```ts
if (params.conversationContext) {
  const ctxParts: string[] = [];
  if (params.conversationContext.customer) {
    const c = params.conversationContext.customer;
    ctxParts.push(`Customer: ${c.name || "Unknown"} (segment: ${c.segment || "new"})`);
    if (c.lifetimeValue && c.lifetimeValue > 0) {
      ctxParts.push(`Lifetime value: ₹${c.lifetimeValue.toFixed(2)}`);
    }
    if (c.lastOrderAt) {
      ctxParts.push(`Last order: ${c.lastOrderAt.toISOString().split("T")[0]}`);
    }
  }
  if (params.conversationContext.activeFlow) {
    ctxParts.push(`Active conversation flow: ${params.conversationContext.activeFlow}`);
  }
  if (params.conversationContext.cartItems && params.conversationContext.cartItems.length > 0) {
    const cartSummary = params.conversationContext.cartItems
      .map((i) => `${i.title} × ${i.quantity} @ ₹${i.unitPrice}`)
      .join(", ");
    ctxParts.push(`Current cart: ${cartSummary}`);
  }
  if (params.conversationContext.customerOrders && params.conversationContext.customerOrders.length > 0) {
    const ordersSummary = params.conversationContext.customerOrders
      .map((o) => `${o.orderNumber} (${o.status}, ₹${o.totalAmount}, ${o.placedAt.toISOString().split("T")[0]})`)
      .join("; ");
    ctxParts.push(`Recent orders: ${ordersSummary}`);
  }
  if (params.conversationContext.customerAppointments && params.conversationContext.customerAppointments.length > 0) {
    const apptsSummary = params.conversationContext.customerAppointments
      .map((a) => `${a.identifier} (${a.status}, ${a.scheduledAt.toISOString().split("T")[0]}${a.serviceName ? `, ${a.serviceName}` : ""})`)
      .join("; ");
    ctxParts.push(`Recent appointments: ${apptsSummary}`);
  }
  if (ctxParts.length > 0) {
    messages.push({
      role: "system",
      content: `Conversation context (use this to resolve references like "it", "that", "this"):\n${ctxParts.join("\n")}`,
    });
  }
}
```

**Wire `activeEmployeeRoles` into `buildFullSystemPrompt`** (if it's called inside ragQuery — search the codebase). If `buildFullSystemPrompt` is already called with `activeEmployeeRoles` from somewhere, just pass it through. If not, add the call in ragQuery stage 5 (before the LLM messages).

---

## STEP 2 — Build Product Catalog RAG

Create `src/lib/r1-receptionist/catalog-rag.ts`:

```ts
import { db } from "@/lib/db";

export interface CatalogMatch {
  listingId: string;
  title: string;
  description?: string;
  category?: string;
  price: number;        // current selling price (or price if no sellingPrice)
  mrp?: number;         // original MRP (for strikethrough)
  discountPct?: number;
  unit?: string;
  images?: string[];
  inStock: boolean;
  quantityInStock?: number;
  storefrontId?: string;
  matchScore: number;   // 0.0 - 1.0 (fuzzy match confidence)
}

/**
 * Search the tenant's AssetListings for products matching the query.
 * Uses fuzzy matching on title + tags + category.
 * Returns up to `limit` matches, sorted by matchScore descending.
 */
export async function searchCatalog(params: {
  tenantId: string;
  query: string;
  limit?: number;
  includeUnpublished?: boolean;  // default false
}): Promise<CatalogMatch[]> {
  const limit = params.limit ?? 5;
  const normalizedQuery = params.query.toLowerCase().trim();

  // Get all published listings for this tenant (or all if includeUnpublished)
  const listings = await db.assetListing.findMany({
    where: {
      tenantId: params.tenantId,
      ...(params.includeUnpublished ? {} : { isPublished: true }),
    },
    select: {
      id: true,
      title: true,
      description: true,
      category: true,
      price: true,
      sellingPrice: true,
      mrp: true,
      discountPct: true,
      unit: true,
      images: true,
      quantityInStock: true,
      storefrontId: true,
      tags: true,
    },
  });

  if (listings.length === 0) return [];

  // Score each listing by fuzzy match against the query
  const scored = listings.map((l) => {
    const titleLower = l.title.toLowerCase();
    const tagsLower = (l.tags as string[] | null)?.map((t) => t.toLowerCase()) || [];
    const categoryLower = l.category?.toLowerCase() || "";
    const descriptionLower = l.description?.toLowerCase() || "";

    // Exact match on title = 1.0
    // Title contains query = 0.9
    // Tag contains query = 0.8
    // Category contains query = 0.7
    // Description contains query = 0.5
    // Token overlap = 0.3-0.6
    let score = 0;
    if (titleLower === normalizedQuery) score = 1.0;
    else if (titleLower.includes(normalizedQuery)) score = 0.9;
    else if (tagsLower.some((t) => t.includes(normalizedQuery) || normalizedQuery.includes(t))) score = 0.8;
    else if (categoryLower.includes(normalizedQuery)) score = 0.7;
    else if (descriptionLower.includes(normalizedQuery)) score = 0.5;
    else {
      // Token overlap — split query into words, count how many appear in title/tags
      const queryTokens = normalizedQuery.split(/\s+/).filter((t) => t.length > 2);
      const listingTokens = new Set([
        ...titleLower.split(/\s+/),
        ...tagsLower.flat().split(/\s+/),
        ...categoryLower.split(/\s+/),
      ]);
      const overlap = queryTokens.filter((t) => listingTokens.has(t)).length;
      if (queryTokens.length > 0) {
        score = 0.3 + 0.3 * (overlap / queryTokens.length);
      }
    }

    return {
      listingId: l.id,
      title: l.title,
      description: l.description || undefined,
      category: l.category || undefined,
      price: l.sellingPrice > 0 ? l.sellingPrice : l.price,
      mrp: l.mrp || undefined,
      discountPct: l.discountPct || undefined,
      unit: l.unit || undefined,
      images: (l.images as string[] | null) || undefined,
      inStock: (l.quantityInStock ?? 0) > 0,
      quantityInStock: l.quantityInStock ?? undefined,
      storefrontId: l.storefrontId || undefined,
      matchScore: score,
    };
  });

  // Filter out low-confidence matches (< 0.3) and return top N
  return scored
    .filter((s) => s.matchScore >= 0.3)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, limit);
}

/**
 * Format a CatalogMatch as a RichResponse with a product_card block + "Add to Cart" button.
 * Used by the FAQ handler when RAG retrieves a product listing.
 */
export function formatProductCardAsRichResponse(match: CatalogMatch, businessName: string): any {
  const priceText = match.mrp && match.mrp > match.price
    ? `₹${match.price}${match.unit ? `/${match.unit}` : ""} (was ₹${match.mrp})`
    : `₹${match.price}${match.unit ? `/${match.unit}` : ""}`;
  const stockText = match.inStock
    ? match.quantityInStock
      ? `${match.quantityInStock} in stock`
      : "In stock"
    : "Out of stock";

  return {
    text: `${match.title} — ${priceText}. ${stockText}.`,
    rich: [
      {
        type: "product_card",
        name: match.title,
        price: match.price,
        image: match.images?.[0],
        description: match.description?.slice(0, 200),
        inStock: match.inStock,
      },
    ],
    suggestions: ["Add to cart", "View details"],
    cta: {
      label: "Add to Cart",
      action: `add_to_cart:${match.listingId}`,
    },
  };
}

/**
 * Format multiple CatalogMatches as a RichResponse with a carousel block.
 * Used when the customer asks a broad question like "show me rice products".
 */
export function formatProductCarouselAsRichResponse(matches: CatalogMatch[], businessName: string): any {
  return {
    text: `I found ${matches.length} products matching your search:`,
    rich: [
      {
        type: "carousel",
        title: `Products from ${businessName}`,
        items: matches.map((m) => ({
          id: m.listingId,
          title: m.title,
          subtitle: `₹${m.price}${m.unit ? `/${m.unit}` : ""} • ${m.inStock ? "In stock" : "Out of stock"}`,
          image: m.images?.[0],
          action: `add_to_cart:${m.listingId}`,
        })),
      },
    ],
    suggestions: matches.slice(0, 3).map((m) => `Add ${m.title} to cart`),
  };
}
```

---

## STEP 3 — Wire Catalog RAG into the FAQ Handler

Modify `src/lib/r1-receptionist/conversation-manager.ts:handleFaq` (from Phase 1A):

```ts
async function handleFaq(
  ctx: ConversationContext,
  params: HandleMessageParams,
  chatbot: any,
  tenant: any
): Promise<HandlerResult> {
  const plan = { queryLimit: 10000, tier: tenant.planTier };

  // NEW: Load customer orders + appointments for conversation context
  const [customerOrders, customerAppointments] = await Promise.all([
    loadCustomerOrders(ctx.tenantId, ctx.customer?.id),
    loadCustomerAppointments(ctx.tenantId, ctx.customer?.id, ctx.businessType),
  ]);

  // NEW: Search the product catalog for matches (always — even if intent is faq,
  // the question might be about a product, e.g. "do you have jeera rice?")
  const catalogMatches = await searchCatalog({
    tenantId: ctx.tenantId,
    query: params.message,
    limit: 3,
  });

  // Build the conversationContext for ragQuery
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
    cartItems: ctx.cartItems || undefined,
    customerOrders: customerOrders.length > 0 ? customerOrders : undefined,
    customerAppointments: customerAppointments.length > 0 ? customerAppointments : undefined,
  };

  // Load active AI Employee roles for persona injection
  const activeRoles = await db.aiEmployeeRoleConfig.findMany({
    where: { tenantId: params.tenantId, isActive: true },
    select: { roleId: true },
  });
  const activeEmployeeRoles = activeRoles.map((r) => r.roleId);

  // Call ragQuery with the enhanced context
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
    conversationContext,
    activeEmployeeRoles,
  });

  // NEW: If RAG groundedness is low AND we have catalog matches, prefer the catalog
  // (e.g. "do you have jeera rice?" — if RAG says "I don't know" but we have the product,
  // return the product card instead)
  if (
    (result.confidence ?? 0) < 0.6 &&
    catalogMatches.length > 0 &&
    catalogMatches[0].matchScore > 0.5
  ) {
    const richResponse =
      catalogMatches.length === 1
        ? formatProductCardAsRichResponse(catalogMatches[0], ctx.businessName)
        : formatProductCarouselAsRichResponse(catalogMatches, ctx.businessName);
    return {
      response: richResponse,
      escalated: false,
      confidence: catalogMatches[0].matchScore,
    };
  }

  // NEW: If RAG groundedness is below threshold, escalate (don't fall back to fallbackMsg)
  if ((result.confidence ?? 0) < 0.6) {
    // Phase 1B: real escalation
    const escalationId = await createEscalation({
      tenantId: ctx.tenantId,
      conversationId: ctx.conversationId,
      customerPhone: ctx.customerPhone,
      customerMessage: params.message,
      aiConfidence: result.confidence ?? 0,
      triggerReason: "low_confidence",
    });
    const escalationMsg = `I'm not 100% sure about that. Let me check with ${ctx.businessName} and get back to you shortly.`;
    return {
      response: escalationMsg,
      escalated: true,
      escalationId,
    };
  }

  return {
    response: result.richResponse || result.response,
    escalated: false,
    confidence: result.confidence,
  };
}

async function loadCustomerOrders(
  tenantId: string,
  customerId: string | undefined
): Promise<{ orderNumber: string; status: string; placedAt: Date; totalAmount: number }[]> {
  if (!customerId) return [];
  const orders = await db.marketplaceOrder.findMany({
    where: { tenantId, /* consumerId mapping — see ASSET docs */ },
    orderBy: { placedAt: "desc" },
    take: 3,
    select: { orderNumber: true, orderState: true, placedAt: true, grandTotalPaise: true },
  });
  return orders.map((o) => ({
    orderNumber: o.orderNumber,
    status: o.orderState,
    placedAt: o.placedAt,
    totalAmount: (o.grandTotalPaise ?? 0) / 100,
  }));
}

async function loadCustomerAppointments(
  tenantId: string,
  customerId: string | undefined,
  businessType: string
): Promise<{ identifier: string; scheduledAt: Date; status: string; serviceName?: string }[]> {
  if (!customerId) return [];
  // For salon/clinic/coaching verticals — load the most recent appointment
  if (businessType === "salon") {
    const appts = await db.salonAppointment.findMany({
      where: { tenantId, customerId },
      orderBy: { scheduledAt: "desc" },
      take: 1,
      select: { identifier: true, scheduledAt: true, status: true },
    });
    return appts.map((a) => ({
      identifier: a.identifier,
      scheduledAt: a.scheduledAt,
      status: a.status,
    }));
  }
  // For clinic + coaching — similar lookups (add when those verticals are tested)
  return [];
}
```

---

## STEP 4 — Build the Real Escalation Service

Create `src/lib/r1-receptionist/escalation-service.ts`:

```ts
import { db } from "@/lib/db";
import { sendMessage } from "@/lib/whatsapp-service";
import { generateTicketNumber } from "@/lib/ticket-service";  // or wherever this lives — search for "TKT-" generation

const OWNER_ESCALATION_THRESHOLD = 0.6;  // configurable per-tenant in Phase 5

/**
 * Create a real escalation: Ticket + AiEscalationLog + WhatsApp notification to owner.
 * Returns the escalation ID + ticket ID.
 */
export async function createEscalation(params: {
  tenantId: string;
  conversationId: string;
  customerPhone: string;
  customerMessage: string;
  aiConfidence: number;
  triggerReason: "low_confidence" | "explicit_request" | "unsupported_flow" | "out_of_scope";
}): Promise<string> {
  // 1. Load tenant for owner phone + business name
  const tenant = await db.tenant.findUnique({
    where: { id: params.tenantId },
    select: { name: true, whatsappNumber: true },
  });
  if (!tenant) {
    throw new Error(`Tenant ${params.tenantId} not found`);
  }

  // 2. Generate ticket number (TKT-YYYY-NNNN format — search for the existing generator)
  const ticketNumber = await generateTicketNumber(params.tenantId);

  // 3. Create the Ticket (sourceType: "ai_agent" — audit point: Ticket.sourceType supports this)
  const ticket = await db.ticket.create({
    data: {
      tenantId: params.tenantId,
      ticketNumber,
      title: `Customer question from ${params.customerPhone}`,
      description: params.customerMessage,
      status: "open",
      priority: "medium",
      sourceType: "ai_agent",
      sourceMessageId: null,
      conversationId: params.conversationId,
      tags: ["ai_escalation", params.triggerReason],
      openedAt: new Date(),
      createdByName: "R1 Receptionist",
    },
  });

  // 4. Create / update the AiEscalationLog row (with the ticketId)
  const escalation = await db.aiEscalationLog.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      customerPhone: params.customerPhone,
      customerMessage: params.customerMessage,
      aiConfidence: params.aiConfidence,
      triggerReason: params.triggerReason,
      ticketId: ticket.id,
      status: "open",
    },
  });

  // 5. Send WhatsApp notification to the owner (if owner phone is known)
  // For Phase 1B, use tenant.whatsappNumber as the owner's WhatsApp (this is the BUSINESS number —
  // the OWNER'S personal number might be different. Phase 5 will add a `Tenant.ownerPhone` field.)
  const ownerPhone = tenant.whatsappNumber;  // placeholder
  if (ownerPhone) {
    const ownerMessage = formatOwnerNotification({
      businessName: tenant.name,
      customerPhone: params.customerPhone,
      customerMessage: params.customerMessage,
      triggerReason: params.triggerReason,
      ticketNumber,
    });
    await sendMessage(ownerPhone, ownerMessage);

    // Update the escalation log: ownerNotifiedAt set
    await db.aiEscalationLog.update({
      where: { id: escalation.id },
      data: { ownerNotifiedAt: new Date(), status: "owner_notified" },
    });
  }

  return escalation.id;
}

/**
 * Route the owner's WhatsApp response back to the customer.
 * Called from receiveMessage when the sender's phone matches the tenant's owner phone.
 */
export async function routeOwnerResponse(params: {
  tenantId: string;
  ownerPhone: string;
  ownerResponse: string;
}): Promise<{ routed: boolean; escalationId?: string; customerId?: string }> {
  // 1. Find the most recent OPEN escalation for this tenant (status: open or owner_notified)
  const escalation = await db.aiEscalationLog.findFirst({
    where: {
      tenantId: params.tenantId,
      status: { in: ["open", "owner_notified"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!escalation) {
    return { routed: false };  // no open escalation — treat as a new conversation (let the normal flow handle it)
  }

  // 2. Send the owner's response to the customer via WhatsApp
  await sendMessage(escalation.customerPhone, params.ownerResponse);

  // 3. Update the escalation: ownerRespondedAt + ownerResponse + status: owner_responded
  await db.aiEscalationLog.update({
    where: { id: escalation.id },
    data: {
      ownerRespondedAt: new Date(),
      ownerResponse: params.ownerResponse,
      status: "owner_responded",
    },
  });

  // 4. Update the linked Ticket (mark as in_progress + add a TicketEvent)
  if (escalation.ticketId) {
    await db.ticket.update({
      where: { id: escalation.ticketId },
      data: {
        status: "in_progress",
        firstResponseAt: new Date(),
        lastUpdatedAt: new Date(),
      },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: escalation.ticketId,
        event: "owner_response",
        actorType: "owner",
        content: params.ownerResponse,
      },
    });
  }

  // 5. After 1 hour (configurable), auto-resolve the escalation if the customer doesn't reply.
  // For Phase 1B, just mark it as resolved after the owner responds (assume single exchange).
  // Phase 5 will add a "markResolved" admin endpoint.
  await db.aiEscalationLog.update({
    where: { id: escalation.id },
    data: { status: "resolved", resolvedAt: new Date() },
  });

  if (escalation.ticketId) {
    await db.ticket.update({
      where: { id: escalation.ticketId },
      data: { status: "resolved", resolvedAt: new Date(), lastUpdatedAt: new Date() },
    });
  }

  return { routed: true, escalationId: escalation.id };
}

/**
 * Format the WhatsApp notification message sent to the owner.
 */
function formatOwnerNotification(params: {
  businessName: string;
  customerPhone: string;
  customerMessage: string;
  triggerReason: string;
  ticketNumber: string;
}): string {
  const reasonText = {
    low_confidence: "I couldn't find a confident answer in our knowledge base",
    explicit_request: "The customer asked to speak with you",
    unsupported_flow: "This is a feature I can't handle yet (booking/order/etc.)",
    out_of_scope: "This was outside my scope",
  }[params.triggerReason] || "I need your help";

  return `🔔 Customer question for ${params.businessName}

From: ${params.customerPhone}
Reason: ${reasonText}
Ticket: ${params.ticketNumber}

Customer's message:
"${params.customerMessage}"

Reply to this message and I'll forward your answer to the customer.`;
}

/**
 * Get all open escalations for a tenant (used by Phase 5 admin dashboard).
 */
export async function listOpenEscalations(tenantId: string, limit = 50) {
  return db.aiEscalationLog.findMany({
    where: { tenantId, status: { in: ["open", "owner_notified", "owner_responded"] } },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { conversation: { select: { channel: true, customerIdentifierHash: true } } },
  });
}
```

**Find the existing `generateTicketNumber` helper** — search the codebase for `TKT-YYYY` generation. If it doesn't exist as a standalone function, copy the pattern from `src/lib/copilot/agent-loop.ts:createHandoffTicket` (line 855 — writes `ticketNumber format TKT-YYYY-NNNN`). For Phase 1B, you can also just inline it:

```ts
async function generateTicketNumber(tenantId: string): Promise<string> {
  const year = new Date().getFullYear();
  const count = await db.ticket.count({ where: { tenantId } });
  const num = String(count + 1).padStart(4, "0");
  return `TKT-${year}-${num}`;
}
```

---

## STEP 5 — Detect Owner Messages in `receiveMessage`

Modify `src/lib/whatsapp-service.ts:receiveMessage` — at the START of the message-handling section (after extracting the customer phone, around line 730), add an owner-phone check:

```ts
// After extracting the customer phone (line ~730) and finding the tenant:

// NEW (Phase 1B): Check if the sender is the tenant's owner
const ownerPhone = tenant.whatsappNumber;  // placeholder — see note below
const isOwnerMessage =
  ownerPhone &&
  normalizePhone(phone) === normalizePhone(ownerPhone) &&
  userText &&  // must have text
  !message.type.includes("status");  // ignore status callbacks

if (isOwnerMessage) {
  // The owner is replying to an escalation. Route the response back to the customer.
  const { routeOwnerResponse } = require("./r1-receptionist/escalation-service");
  const result = await routeOwnerResponse({
    tenantId,
    ownerPhone: phone,
    ownerResponse: userText,
  });

  if (result.routed) {
    // Persist the owner's message in the conversation log (for audit)
    await db.message.create({
      data: {
        conversationId: escalation.conversationId,  // the escalation's conversation
        role: "assistant",  // from the customer's perspective, this is the AI relaying the owner's reply
        content: `[Owner response] ${userText}`,
        modelUsed: "r1-escalation-relay",
      },
    });

    return {
      processed: true,
      tenantId,
      ownerResponseRouted: true,
      escalationId: result.escalationId,
      dev: process.env.NODE_ENV !== "production",
    };
  }
  // If not routed (no open escalation), fall through to normal flow — the owner's message
  // is treated as a new conversation from a customer (the owner IS using WhatsApp to test R1).
}
```

**`normalizePhone` helper** — add to `whatsapp-service.ts` or use an existing one:
```ts
function normalizePhone(phone: string): string {
  return phone.replace(/[^\d]/g, "").replace(/^91/, "");  // strip + and country code
}
```

**Critical note on owner phone:** Phase 1B uses `tenant.whatsappNumber` as a stand-in for the owner's phone. This is actually the BUSINESS's WhatsApp number (the one customers message). The owner's PERSONAL phone (where they receive escalation notifications) should be a separate field. For Phase 1B, this is OK because:
- The owner gets the escalation notification on the BUSINESS WhatsApp number (they manage it)
- The owner replies from the same BUSINESS number
- R1 detects the reply by matching the sender phone to `tenant.whatsappNumber`

**Phase 5 will add a `Tenant.ownerPhone` field** for the case where the owner uses a different phone. For Phase 1B, the placeholder works for the demo.

---

## STEP 6 — Replace the Phase 1A Escalation Stub

In `src/lib/r1-receptionist/conversation-manager.ts`, replace the `createEscalationStub` function (from Phase 1A) with a call to the real `createEscalation`:

```ts
// OLD (Phase 1A stub):
import { createEscalationStub } from "./conversation-manager";  // remove this

// NEW (Phase 1B real service):
import { createEscalation } from "./escalation-service";

// In handleBookingStub, handleOrderStub, handleWaitlistStub, handleStatusStub, handleEscalationStub:
// Replace:
//   escalationId: await createEscalationStub({ ... }),
// With:
//   escalationId: await createEscalation({ ... }),
```

The `triggerReason` for the stubs is `"unsupported_flow"` (unchanged). For `handleEscalationStub` (the explicit "talk to human" case), the `triggerReason` is `"explicit_request"`. For the FAQ handler's low-confidence case (new in Phase 1B), the `triggerReason` is `"low_confidence"`.

---

## STEP 7 — Tests

Create `tests/r1-escalation.test.ts`:

```ts
import { describe, test, expect, beforeAll, afterEach } from "bun:test";
import { db } from "../src/lib/db";
import { createEscalation, routeOwnerResponse, listOpenEscalations } from "../src/lib/r1-receptionist/escalation-service";
import { searchCatalog, formatProductCardAsRichResponse } from "../src/lib/r1-receptionist/catalog-rag";

const TEST_TENANT_ID = "sharma-kirana-test";

describe("R1 Escalation + Catalog RAG — Phase 1B", () => {
  let conversationId: string;
  let customerPhone: string;

  beforeAll(async () => {
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-escalation-${Date.now()}`,
        sessionId: `test_esc_${Date.now()}`,
      },
    });
    conversationId = conversation.id;
    customerPhone = "+919999900101";
  });

  afterEach(async () => {
    // Clean up escalations + tickets between tests
    await db.aiEscalationLog.deleteMany({ where: { conversationId } });
  });

  test("createEscalation creates a Ticket + AiEscalationLog + notifies owner", async () => {
    const escalationId = await createEscalation({
      tenantId: TEST_TENANT_ID,
      conversationId,
      customerPhone,
      customerMessage: "What's your return policy for electronics?",
      aiConfidence: 0.4,
      triggerReason: "low_confidence",
    });

    const escalation = await db.aiEscalationLog.findUnique({
      where: { id: escalationId },
      include: { conversation: true },
    });
    expect(escalation).toBeTruthy();
    expect(escalation!.aiConfidence).toBe(0.4);
    expect(escalation!.triggerReason).toBe("low_confidence");
    expect(escalation!.ticketId).toBeTruthy();
    expect(escalation!.ownerNotifiedAt).toBeTruthy();
    expect(escalation!.status).toBe("owner_notified");

    const ticket = await db.ticket.findUnique({ where: { id: escalation!.ticketId! } });
    expect(ticket).toBeTruthy();
    expect(ticket!.sourceType).toBe("ai_agent");
    expect(ticket!.tags).toContain("ai_escalation");
    expect(ticket!.ticketNumber).toMatch(/^TKT-\d{4}-\d{4}$/);
  });

  test("routeOwnerResponse forwards the owner's reply to the customer", async () => {
    const escalationId = await createEscalation({
      tenantId: TEST_TENANT_ID,
      conversationId,
      customerPhone,
      customerMessage: "Do you have organic vegetables?",
      aiConfidence: 0.3,
      triggerReason: "low_confidence",
    });

    const result = await routeOwnerResponse({
      tenantId: TEST_TENANT_ID,
      ownerPhone: "+919999900000",  // the business number
      ownerResponse: "Yes, we have organic vegetables in stock. Come visit us today!",
    });

    expect(result.routed).toBe(true);
    expect(result.escalationId).toBe(escalationId);

    const escalation = await db.aiEscalationLog.findUnique({
      where: { id: escalationId },
    });
    expect(escalation!.ownerResponse).toContain("organic vegetables");
    expect(escalation!.status).toBe("resolved");
    expect(escalation!.ownerRespondedAt).toBeTruthy();
    expect(escalation!.resolvedAt).toBeTruthy();
  });

  test("routeOwnerResponse returns routed=false when no open escalation exists", async () => {
    const result = await routeOwnerResponse({
      tenantId: TEST_TENANT_ID,
      ownerPhone: "+919999900000",
      ownerResponse: "Hello",
    });
    expect(result.routed).toBe(false);
  });

  test("listOpenEscalations returns only non-resolved escalations", async () => {
    await createEscalation({
      tenantId: TEST_TENANT_ID,
      conversationId,
      customerPhone,
      customerMessage: "Open question 1",
      aiConfidence: 0.3,
      triggerReason: "low_confidence",
    });
    const resolved = await createEscalation({
      tenantId: TEST_TENANT_ID,
      conversationId,
      customerPhone,
      customerMessage: "Resolved question",
      aiConfidence: 0.3,
      triggerReason: "low_confidence",
    });
    await routeOwnerResponse({
      tenantId: TEST_TENANT_ID,
      ownerPhone: "+919999900000",
      ownerResponse: "Resolved answer",
    });

    const open = await listOpenEscalations(TEST_TENANT_ID);
    expect(open.length).toBeGreaterThanOrEqual(1);
    expect(open.find((e) => e.id === resolved)).toBeFalsy();  // resolved is excluded
  });

  test("searchCatalog finds products by title match", async () => {
    // First ensure the test tenant has a listing with "jeera rice" in the title
    const listing = await db.assetListing.create({
      data: {
        tenantId: TEST_TENANT_ID,
        title: "India Gate Jeera Rice 1kg",
        price: 300,
        sellingPrice: 280,
        mrp: 300,
        discountPct: 6.67,
        unit: "kg",
        isPublished: true,
        quantityInStock: 50,
        tags: ["rice", "jeera", "staple"],
      },
    });

    const matches = await searchCatalog({
      tenantId: TEST_TENANT_ID,
      query: "jeera rice",
    });
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].title).toContain("Jeera Rice");
    expect(matches[0].matchScore).toBeGreaterThan(0.5);
    expect(matches[0].price).toBe(280);

    // Cleanup
    await db.assetListing.delete({ where: { id: listing.id } });
  });

  test("searchCatalog returns empty for no matches", async () => {
    const matches = await searchCatalog({
      tenantId: TEST_TENANT_ID,
      query: "xyzzynomatch",
    });
    expect(matches).toEqual([]);
  });

  test("formatProductCardAsRichResponse includes the Add to Cart CTA", async () => {
    const match = {
      listingId: "test-listing-1",
      title: "Test Product",
      price: 100,
      mrp: 120,
      discountPct: 16.67,
      unit: "kg",
      inStock: true,
      quantityInStock: 10,
      matchScore: 1.0,
    };
    const rich = formatProductCardAsRichResponse(match, "Test Business");
    expect(rich.text).toContain("Test Product");
    expect(rich.text).toContain("₹100");
    expect(rich.rich[0].type).toBe("product_card");
    expect(rich.cta.label).toBe("Add to Cart");
    expect(rich.cta.action).toBe("add_to_cart:test-listing-1");
  });

  test("ragQuery conversationContext param is accepted (integration smoke test)", async () => {
    // This test verifies the ragQuery signature accepts conversationContext without error.
    // It doesn't verify the LLM output (which requires real API calls).
    const { ragQuery } = require("../src/lib/ai");
    const chatbot = await db.chatbot.findFirst({ where: { tenantId: TEST_TENANT_ID } });
    if (!chatbot) return;  // skip if no chatbot

    try {
      // Call with conversationContext — should not throw on param validation
      // (the actual LLM call may fail in tests without real API keys, that's OK)
      const result = await ragQuery({
        chatbot,
        tenantId: TEST_TENANT_ID,
        message: "test",
        plan: { queryLimit: 10000, tier: "starter" },
        history: [],
        conversationContext: {
          customer: { name: "Test", segment: "regular" },
          activeFlow: null,
          cartItems: [{ listingId: "1", title: "Test", quantity: 1, unitPrice: 100 }],
        },
      });
      expect(result).toBeTruthy();
    } catch (e) {
      // LLM call may fail in test env — that's fine, we just verified the param is accepted
      expect(String(e)).toMatch(/api|key|network|fetch/i);
    }
  });
});
```

Total: ~8 tests, ~32 assertions.

---

## STEP 8 — Acceptance Criteria

1. **Schema is in sync:** `bun run db:push` — no migration needed (no schema changes in 1B; only service code).

2. **Tests pass:** `bun tests/r1-escalation.test.ts` — all 8 tests pass, ~32 assertions.

3. **Phase 1A tests still pass:** `bun tests/r1-conversation-manager.test.ts` — all 12 tests still pass (no regression).

4. **Existing tests still pass:** `bun tests/whatsapp-webhook.test.ts` + `bun tests/ai-employee-*.test.ts` — no regression.

5. **End-to-end escalation flow works on Sharma Kirana:**
   - Activate R1 for Sharma Kirana (if not already).
   - Send a WhatsApp message with a question that's NOT in the knowledge base (e.g. "What's your return policy for electronics?").
   - Verify R1 responds with "I'm not 100% sure about that. Let me check with [business]...".
   - Verify an `AiEscalationLog` row was created with `status: "owner_notified"`.
   - Verify a `Ticket` was created with `sourceType: "ai_agent"`, `tags: ["ai_escalation", "low_confidence"]`.
   - Verify (in dev mode) a WhatsApp notification was sent to the owner phone (synthetic dev_msg_*).
   - Send a WhatsApp message from the owner phone with an answer (e.g. "7-day replacement for electronics").
   - Verify the response was forwarded to the customer (synthetic dev send).
   - Verify the `AiEscalationLog` status is now `resolved`, with `ownerResponse` populated.

6. **Catalog RAG works:**
   - Send "Do you have jeera rice?" to the Sharma Kirana chatbot.
   - Verify the response is a RichResponse with a `product_card` block (if the listing exists) OR an escalation (if it doesn't).
   - For an existing listing, verify the `product_card` shows the title, price, stock status, and "Add to Cart" CTA.

7. **Lint passes:** `bun run lint` — 0 errors.

8. **Agent Browser verification:** Open the merchant dashboard. Send a test escalation via the dev webhook. Verify the dashboard still loads (the R1 dashboard UI comes in Phase 5).

---

## CRITICAL — Do Not

1. **Do NOT modify the existing `ragQuery` behavior for non-R1 callers.** The `conversationContext` param is optional. If not passed, `ragQuery` works exactly as before. This is critical for backward compatibility with the widget + demo channels.

2. **Do NOT call `ragQuery` with `conversationContext` for non-R1 tenants.** Only R1 has the Conversation Manager. Other tenants (widget, demo) should call ragQuery without the new param. The conversation-manager's `handleFaq` is the only caller that passes `conversationContext`.

3. **Do NOT break the existing Ticket model's constraints.** The `Ticket` model has `sourceType` enum values: "manual" | "reaction" | "automation" | "ai_agent". Use `"ai_agent"` for R1 escalations (it's already in the enum — verified in the audit).

4. **Do NOT send the owner notification if `ownerPhone` is null.** Some tenants may not have a WhatsApp number configured. In that case, create the escalation with `status: "open"` (not `owner_notified`) and log a warning. Phase 5 will add admin UI to view these un-notified escalations.

5. **Do NOT auto-resolve escalations too aggressively.** For Phase 1B, after a single owner response, mark the escalation as `resolved`. This is OK for the MVP. Phase 5 will add a manual `markResolved` endpoint + auto-resolve after 24h of customer silence.

6. **Do NOT confuse the owner's WhatsApp number with the business's WhatsApp number.** For Phase 1B, they're the same (`tenant.whatsappNumber`). Phase 5 adds `Tenant.ownerPhone` as a separate field. Document this assumption in the code.

7. **Do NOT include the full customer message in the owner notification if it's longer than 1000 chars.** WhatsApp has a 4096-char limit for text messages, but for readability, truncate the customer's question to 500 chars with "..." if it exceeds that.

8. **Do NOT persist the catalog search results in the RAG context.** The catalog search is a separate code path from the RAG retrieval. The catalog matches are used to FORMAT the response (product_card), not to AUGMENT the LLM context. (Phase 6 may revisit this — for Phase 1B, keep them separate.)

9. **Do NOT call `searchCatalog` for every message.** Only call it when the intent is `faq` OR `order` (Phase 3). For `booking` / `waitlist` / `escalation` / `greeting`, skip the catalog search (saves a DB query). The `handleFaq` function above always calls it — that's OK because FAQ is the most common intent.

---

## NEXT PHASE HANDOFF

Phase 2 (Booking Flow) depends on:
- The `ConversationState.activeFlow` + `flowData` fields (created in Phase 1A) — Phase 2 uses these to track the booking flow state (selected slot, confirmed, etc.)
- The `handleBookingStub` in conversation-manager (from Phase 1A) — Phase 2 replaces it with the real `handleBooking` function
- The escalation service (built in Phase 1B) — Phase 2 doesn't use it directly, but the booking flow's "owner approval" for `approve`-autonomy actions uses the same Ticket + WhatsApp notification pattern
- The RichResponse + sendRichResponse infrastructure (existing) — Phase 2 builds WhatsApp list messages for slot selection

Phase 2 will also need to bridge the coaching-erp tool handlers in `src/lib/copilot/tool-handlers.ts` (audit gap #1) — the `coaching.admit_student`, `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp` slugs are declared in R1's config but their handlers aren't registered.

---

**END OF PHASE 1B PROMPT**
