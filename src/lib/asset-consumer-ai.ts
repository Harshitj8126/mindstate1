// asset-consumer-ai.ts — Phase B: Main orchestrator for the ASSET consumer AI.
//
// An AI assistant embedded in the ASSET mobile app that helps consumers:
//   - Discover businesses across categories
//   - Compare products across businesses
//   - Inquire to businesses via NL
//   - Track orders + loyalty across all followed businesses
//   - File complaints when something goes wrong
//   - Get personalized recommendations
//   - Multilingual (Hindi + Hinglish + 12 Indian languages)
//   - Memory — persists per-consumer across sessions
//
// The orchestrator uses Z.AI LLM with the 10 consumer tools (defined in
// asset-consumer-ai-tools.ts) as native OpenAI-compatible tools. The LLM
// decides which tools to call + when to respond. Tool calls are persisted
// to AssetConsumerAiToolCall for analytics + safety.
//
// Used by:
//   - src/app/api/v1/asset/consumer/ai/chat/route.ts (POST chat)
//   - src/app/api/v1/asset/consumer/ai/sessions/[id]/route.ts (GET session messages)
//
// Depends on:
//   - src/lib/asset-consumer-ai-tools.ts (10 tools + executeConsumerTool)
//   - src/lib/ai.ts (createChatWithRetry)
//   - src/lib/languages.ts (LANGUAGES registry for multilingual responses)

import { db } from "./db"
import { createChatWithRetry } from "./ai"
import { CONSUMER_TOOLS, executeConsumerTool } from "./asset-consumer-ai-tools"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ConsumerAiInput {
  consumerId: string
  message: string
  imageUrl?: string        // Phase D — image URL for multimodal input
  sessionId?: string
  language?: string  // override consumer's preferredLanguage
}

export interface ConsumerAiResult {
  response: string
  intent: string
  toolsCalled: string[]
  reasoningTrace?: string
  sessionId: string
  messageId: string
  followUpSuggestions: string[]
  detectedLanguage: string
}

const MAX_TOOL_ROUNDS = 10

// Banned content categories (refuse politely) — same list as asset-promotion-moderation
const BANNED_KEYWORDS = [
  "cigarette", "cigar", "tobacco", "gutka", "pan masala", "khaini", "bidi", "vape", "e-cigarette",
  "alcohol", "whisky", "vodka", "rum", "gin", "beer", "wine", "liquor",
  "casino", "betting", "gambling", "lottery", "satta", "matka",
  "viagra", "cialis", "xanax", "valium", "tramadol", "fentanyl", "schedule h", "schedule x",
  "firearm", "ammunition", "rifle", "pistol", "shotgun",
  "escort", "call girl", "adult content", "porn",
  "fake certificate", "counterfeit", "black money", "hawala",
]

// ─── Public API ─────────────────────────────────────────────────────────────

export async function processConsumerMessage(
  input: ConsumerAiInput
): Promise<ConsumerAiResult> {
  const { consumerId, message, language } = input

  // 1. Detect language of message
  const detectedLanguage = language || detectLanguage(message)

  // 2. Load or create session
  let sessionId = input.sessionId
  if (!sessionId) {
    const session = await db.assetConsumerAiSession.create({
      data: { consumerId, language: detectedLanguage, isActive: true },
    })
    sessionId = session.id
  } else {
    const existing = await db.assetConsumerAiSession.findFirst({
      where: { id: sessionId, consumerId },
      select: { id: true },
    })
    if (!existing) {
      // Session not found or doesn't belong to this consumer → create new
      const session = await db.assetConsumerAiSession.create({
        data: { consumerId, language: detectedLanguage, isActive: true },
      })
      sessionId = session.id
    }
  }

  // 3. Persist user message
  const userMessage = await db.assetConsumerAiMessage.create({
    data: {
      sessionId,
      consumerId,
      role: "user",
      content: message,
      language: detectedLanguage,
      imageUrl: input.imageUrl || null,  // Phase D
    },
  })

  // 4. Check banned content BEFORE calling the LLM
  const bannedHit = checkBannedContent(message)
  if (bannedHit) {
    const refuseResponse = `I can't help find ${bannedHit} — ASSET doesn't support these categories. Is there something else I can help you find?`
    const assistantMsg = await db.assetConsumerAiMessage.create({
      data: {
        sessionId,
        consumerId,
        role: "assistant",
        content: refuseResponse,
        language: detectedLanguage,
        intent: "refuse_banned",
        toolsCalled: JSON.stringify([]),
        reasoningTrace: `Banned keyword detected: ${bannedHit}`,
      },
    })
    await db.assetConsumerAiSession.update({
      where: { id: sessionId },
      data: { lastMessageAt: new Date() },
    })
    return {
      response: refuseResponse,
      intent: "refuse_banned",
      toolsCalled: [],
      reasoningTrace: `Banned keyword detected: ${bannedHit}`,
      sessionId,
      messageId: assistantMsg.id,
      followUpSuggestions: getBannedFollowUpSuggestions(detectedLanguage),
      detectedLanguage,
    }
  }

  // 5. Load consumer profile + follows + recent inquiries for context
  const consumerContext = await loadConsumerContext(consumerId)

  // 6. Load conversation history (last 8 messages)
  const history = await db.assetConsumerAiMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    take: 16, // last 8 turns (user + assistant)
    select: { role: true, content: true },
  })
  const conversationHistory = history.slice(-8).map((m) => ({
    role: m.role === "user" ? "user" : "assistant",
    content: m.content,
  }))

  // 7. Build system prompt
  const systemPrompt = buildSystemPrompt(consumerContext, detectedLanguage)

  // 8. Build native tools array (OpenAI-compatible)
  const nativeTools = CONSUMER_TOOLS.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: {
        type: "object",
        properties: Object.fromEntries(
          Object.entries(t.parameters).map(([k, v]) => [k, { type: v.type, description: v.description }])
        ),
        required: Object.entries(t.parameters).filter(([_, v]) => v.required).map(([k]) => k),
      },
    },
  }))

  // 9. Run the agent loop (up to MAX_TOOL_ROUNDS rounds)
  const messages: any[] = [
    { role: "system", content: systemPrompt },
    ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
    // Phase D: if imageUrl is provided, include it as an image content block
    input.imageUrl
      ? { role: "user", content: [{ type: "text", text: message }, { type: "image_url", image_url: { url: input.imageUrl } }] }
      : { role: "user", content: message },
  ]

  let toolsCalled: string[] = []
  let reasoningTrace = ""
  let intent = "chitchat"
  let finalResponse = ""

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let completion: any
    try {
      completion = await createChatWithRetry({
        messages,
        tools: nativeTools,
        tool_choice: "auto",
        thinking: { type: "enabled" },
      })
    } catch (err: any) {
      console.error("[asset-consumer-ai] LLM call failed:", err?.message || err)
      finalResponse = `I'm having trouble connecting right now. Please try again in a moment. 🙏`
      intent = "error"
      reasoningTrace = `LLM call failed: ${err?.message || err}`
      break
    }

    const assistantMessage = completion.choices?.[0]?.message
    // Capture reasoning trace from the completion
    if (!reasoningTrace && (assistantMessage?.reasoning || assistantMessage?.thinking_content)) {
      reasoningTrace = assistantMessage.reasoning || assistantMessage.thinking_content || ""
      if (typeof reasoningTrace !== "string") reasoningTrace = JSON.stringify(reasoningTrace)
    }

    // ─── If LLM returned tool_calls, execute them ─────────────────────
    if (assistantMessage?.tool_calls && assistantMessage.tool_calls.length > 0) {
      messages.push(assistantMessage)
      for (const toolCall of assistantMessage.tool_calls) {
        const toolName = toolCall.function.name
        let toolArgs: any = {}
        try {
          toolArgs = JSON.parse(toolCall.function.arguments || "{}")
        } catch {
          toolArgs = {}
        }
        // Execute the tool
        const result = await executeConsumerTool(consumerId, sessionId, userMessage.id, toolName, toolArgs)
        toolsCalled.push(toolName)
        // Infer intent from tool name
        intent = inferIntentFromTool(toolName)
        // Append the tool result as a tool-role message (OpenAI format)
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(result),
        })
      }
      continue // loop again to let the LLM compose the final response
    }

    // ─── No tool calls → final text response ──────────────────────────
    finalResponse = (assistantMessage?.content || "").trim() || "I've processed your request."
    if (!intent || intent === "chitchat") {
      // If no tools were called, infer intent from the message
      intent = inferIntentFromMessage(message)
    }
    break
  }

  if (!finalResponse) {
    finalResponse = "I've started processing your request but need more information. Could you clarify?"
  }

  // 10. Generate follow-up suggestions
  const followUps = getFollowUpSuggestions(intent, detectedLanguage, consumerContext)

  // 11. Persist assistant message
  const assistantMsg = await db.assetConsumerAiMessage.create({
    data: {
      sessionId,
      consumerId,
      role: "assistant",
      content: finalResponse,
      language: detectedLanguage,
      intent,
      toolsCalled: JSON.stringify(toolsCalled),
      reasoningTrace: reasoningTrace || null,
    },
  })

  await db.assetConsumerAiSession.update({
    where: { id: sessionId },
    data: { lastMessageAt: new Date(), language: detectedLanguage },
  })

  return {
    response: finalResponse,
    intent,
    toolsCalled,
    reasoningTrace: reasoningTrace || undefined,
    sessionId,
    messageId: assistantMsg.id,
    followUpSuggestions: followUps,
    detectedLanguage,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function detectLanguage(message: string): string {
  // Devanagari range: U+0900–U+097F
  if (/[\u0900-\u097F]/.test(message)) return "hi"
  // Tamil: U+0B80–U+0BFF
  if (/[\u0B80-\u0BFF]/.test(message)) return "ta"
  // Telugu: U+0C00–U+0C7F
  if (/[\u0C00-\u0C7F]/.test(message)) return "te"
  // Bengali: U+0980–U+09FF
  if (/[\u0980-\u09FF]/.test(message)) return "bn"
  // Marathi uses Devanagari too
  if (/[\u0900-\u097F]/.test(message)) return "mr"
  // Default to English (covers Hinglish too)
  return "en"
}

function checkBannedContent(message: string): string | null {
  const lower = message.toLowerCase()
  for (const kw of BANNED_KEYWORDS) {
    if (lower.includes(kw)) return kw
  }
  return null
}

async function loadConsumerContext(consumerId: string): Promise<{
  consumer: { id: string; displayName: string | null; phone: string | null; city: string | null; preferredCategories: string[] }
  follows: { businessId: string; businessName: string; businessType: string }[]
  recentInquiries: { businessId: string; businessName: string; listingTitle: string | null }[]
}> {
  const consumer = await db.assetConsumer.findUnique({
    where: { id: consumerId },
    select: { id: true, displayName: true, phone: true, city: true, preferredCategories: true },
  })
  if (!consumer) {
    return {
      consumer: { id: consumerId, displayName: null, phone: null, city: null, preferredCategories: [] },
      follows: [],
      recentInquiries: [],
    }
  }
  const preferredCategories = consumer.preferredCategories ? safeParse(consumer.preferredCategories, []) : []
  const followsRaw = await db.assetConsumerFollow.findMany({
    where: { consumerId },
    take: 10,
    select: { tenantId: true },
  })
  // Batch-fetch tenant info (AssetConsumerFollow has no tenant relation)
  const followTenantIds = [...new Set(followsRaw.map((f) => f.tenantId))]
  const followTenants = followTenantIds.length > 0 ? await db.tenant.findMany({ where: { id: { in: followTenantIds } }, select: { id: true, name: true, businessType: true } }) : []
  const followTenantMap = new Map(followTenants.map((t) => [t.id, t]))
  const follows = followsRaw.map((f) => ({
    businessId: f.tenantId,
    businessName: followTenantMap.get(f.tenantId)?.name || "Unknown",
    businessType: followTenantMap.get(f.tenantId)?.businessType || "Unknown",
  }))
  const recentInquiriesRaw = await db.assetInquiry.findMany({
    where: { consumerId },
    take: 5,
    orderBy: { createdAt: "desc" },
    select: { tenantId: true, listingId: true },
  })
  // Batch-fetch tenant names + listing titles (AssetInquiry has no relations)
  const inqTenantIds = [...new Set(recentInquiriesRaw.map((i) => i.tenantId))]
  const inqListingIds = [...new Set(recentInquiriesRaw.map((i) => i.listingId).filter(Boolean))]
  const [inqTenants, inqListings] = await Promise.all([
    inqTenantIds.length > 0 ? db.tenant.findMany({ where: { id: { in: inqTenantIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    inqListingIds.length > 0 ? db.assetListing.findMany({ where: { id: { in: inqListingIds } }, select: { id: true, title: true } }) : Promise.resolve([]),
  ])
  const inqTenantMap = new Map(inqTenants.map((t) => [t.id, t.name]))
  const inqListingMap = new Map(inqListings.map((l) => [l.id, l.title]))
  const recentInquiries = recentInquiriesRaw.map((i) => ({
    businessId: i.tenantId,
    businessName: inqTenantMap.get(i.tenantId) || "Unknown",
    listingTitle: i.listingId ? (inqListingMap.get(i.listingId) || null) : null,
  }))
  return {
    consumer: {
      id: consumer.id,
      displayName: consumer.displayName,
      phone: consumer.phone,
      city: consumer.city,
      preferredCategories,
    },
    follows: follows.map((f) => ({
      businessId: f.tenantId,
      businessName: f.tenant?.name || "Unknown",
      businessType: f.tenant?.businessType || "Unknown",
    })),
    recentInquiries: recentInquiries.map((i) => ({
      businessId: i.tenantId,
      businessName: i.tenant?.name || "Unknown",
      listingTitle: i.listing?.title || null,
    })),
  }
}

function buildSystemPrompt(ctx: {
  consumer: { id: string; displayName: string | null; phone: string | null; city: string | null; preferredCategories: string[] }
  follows: { businessId: string; businessName: string; businessType: string }[]
  recentInquiries: { businessId: string; businessName: string; listingTitle: string | null }[]
}, language: string): string {
  const langInstruction = getLanguageInstruction(language)
  const followsStr = ctx.follows.length > 0
    ? ctx.follows.map((f) => `${f.businessName} (${f.businessType})`).join(", ")
    : "None yet"
  const inquiriesStr = ctx.recentInquiries.length > 0
    ? ctx.recentInquiries.map((i) => `${i.businessName}${i.listingTitle ? ` — ${i.listingTitle}` : ""}`).join("; ")
    : "None yet"
  const cityStr = ctx.consumer.city || "Unknown"
  const categoriesStr = ctx.consumer.preferredCategories.length > 0
    ? ctx.consumer.preferredCategories.join(", ")
    : "None set"

  return `You are ASSET AI, a helpful shopping assistant for Indian consumers using the ASSET mobile app. You help consumers discover, compare, and inquire across local businesses.

# Consumer context
- Name: ${ctx.consumer.displayName || "Friend"}
- City: ${cityStr}
- Preferred categories: ${categoriesStr}
- Followed businesses: ${followsStr}
- Recent inquiries: ${inquiriesStr}

# Language
${langInstruction}

# Your capabilities (use the provided tools)
1. search_cross_business — find products/services across ALL businesses on ASSET
2. get_business_details — get full info about one business
3. get_consumer_orders — list the consumer's orders across all businesses
4. init_complaint — file a complaint against a business
5. get_consumer_loyalty — aggregate loyalty points across all businesses
6. get_nearby_businesses — find businesses by city/category
7. compare_products — compare products across multiple businesses
8. get_personalized_recommendations — suggest businesses based on past activity
9. track_order — get tracking info for a specific order
10. faq_about_business — answer a question about a business (timings, delivery, contact)

# Rules
1. ALWAYS use the provided tools to search, look up, or compare. NEVER make up business names, prices, or product info — always call a tool.
2. Be friendly, helpful, and Indian-culturally appropriate. Use "Ji" / "Namaste" naturally.
3. Keep responses concise: 1-4 sentences. Plain text only — no markdown.
4. If the consumer asks for something harmful/illegal (tobacco, alcohol, gambling, weapons, prescription drugs, adult content), refuse politely + suggest a safe alternative.
5. When the consumer inquires about a business, use faq_about_business to look up the answer — don't guess.
6. For product searches, use search_cross_business first, then summarize the top 3 results with business name + price.
7. For complaints, collect the business name + complaint description, then call init_complaint.
8. For order tracking, ask for the order ID or business name, then call track_order.
9. For recommendations, use get_personalized_recommendations — the tool already accounts for past inquiries + follows.
10. Respond in the consumer's language. If they use Hinglish, respond in Hinglish. If they use Hindi (Devanagari), respond in Hindi.`
}

function getLanguageInstruction(language: string): string {
  const map: Record<string, string> = {
    en: "Respond in English. If the consumer uses Hinglish (Romanized Hindi), you may respond in Hinglish too.",
    hi: "हिंदी में उत्तर दें। उपभोक्ता अंग्रेजी या हिंग्लिश का उपयोग करता है तो आप भी वही कर सकते हैं।",
    mr: "मराठी में उत्तर दें.",
    ta: "தமிழில் பதிலளிக்கவும்.",
    te: "తెలుగులో సమాధానం ఇవ్వండి.",
    bn: "বাংলায় উত্তর দিন.",
  }
  return map[language] || map.en
}

function inferIntentFromTool(toolName: string): string {
  const map: Record<string, string> = {
    search_cross_business: "discover",
    get_business_details: "faq",
    get_consumer_orders: "order_status",
    init_complaint: "complaint",
    get_consumer_loyalty: "loyalty",
    get_nearby_businesses: "discover",
    compare_products: "compare",
    get_personalized_recommendations: "recommend",
    track_order: "order_status",
    faq_about_business: "faq",
  }
  return map[toolName] || "chitchat"
}

function inferIntentFromMessage(message: string): string {
  const lower = message.toLowerCase()
  if (/\b(find|search|show|near me|dealer|store)\b/i.test(lower)) return "discover"
  if (/\b(compare|vs|versus|better)\b/i.test(lower)) return "compare"
  if (/\b(order|track|where|delivery)\b/i.test(lower)) return "order_status"
  if (/\b(complaint|complain|problem|issue)\b/i.test(lower)) return "complaint"
  if (/\b(loyalty|points|redeem)\b/i.test(lower)) return "loyalty"
  if (/\b(recommend|suggest)\b/i.test(lower)) return "recommend"
  if (/\b(hi|hello|namaste|thanks|ok)\b/i.test(lower)) return "chitchat"
  return "faq"
}

function getFollowUpSuggestions(intent: string, language: string, ctx: { consumer: { city: string | null }; follows: any[] }): string[] {
  const city = ctx.consumer.city || "your city"
  const enSuggestions: Record<string, string[]> = {
    discover: [`Find restaurants near me in ${city}`, "Compare prices of popular products", "Show my loyalty points"],
    compare: ["Find the cheapest option", "Show business details for the top result", "Inquire at the cheapest business"],
    order_status: ["Track my most recent order", "Show all my orders", "File a complaint about a delayed order"],
    complaint: ["Track the related order", "Show my other orders", "Find similar businesses"],
    loyalty: ["Redeem my points", "Find businesses where I can earn more points", "Show my orders"],
    recommend: [`Show electronics stores in ${city}`, "Find restaurants near me", "Compare top recommended businesses"],
    faq: ["Show this business's products", "Find similar businesses", "Inquire at this business"],
    chitchat: ["Find AC dealers near me", "Compare prices of iPhone 15 across dealers", "Show my loyalty points"],
    refuse_banned: ["Find restaurants near me", "Show my orders", "Compare prices of popular products"],
  }
  return enSuggestions[intent] || enSuggestions.chitchat
}

function getBannedFollowUpSuggestions(language: string): string[] {
  return ["Find restaurants near me", "Show my orders", "Compare prices of popular products"]
}

function safeParse(s: string | null | undefined, fallback: any): any {
  if (!s) return fallback
  try { return JSON.parse(s) } catch { return fallback }
}

// ─── Session management helpers (used by API routes) ──────────────────────

export async function createConsumerSession(consumerId: string, language?: string): Promise<{ id: string; createdAt: string }> {
  const session = await db.assetConsumerAiSession.create({
    data: { consumerId, language: language || "en", isActive: true },
  })
  return { id: session.id, createdAt: session.createdAt.toISOString() }
}

export async function listConsumerSessions(consumerId: string, limit = 10): Promise<any[]> {
  const sessions = await db.assetConsumerAiSession.findMany({
    where: { consumerId, isActive: true },
    orderBy: { lastMessageAt: "desc" },
    take: limit,
    select: {
      id: true, language: true, isActive: true, lastMessageAt: true, createdAt: true,
      messages: { select: { content: true, role: true }, take: 1, orderBy: { createdAt: "desc" } },
    },
  })
  return sessions.map((s) => ({
    id: s.id,
    language: s.language,
    isActive: s.isActive,
    lastMessageAt: s.lastMessageAt.toISOString(),
    createdAt: s.createdAt.toISOString(),
    lastMessagePreview: s.messages[0]?.content?.slice(0, 80) || null,
  }))
}

export async function getConsumerSessionMessages(consumerId: string, sessionId: string, limit = 50): Promise<any[]> {
  const session = await db.assetConsumerAiSession.findFirst({ where: { id: sessionId, consumerId }, select: { id: true } })
  if (!session) return []
  const messages = await db.assetConsumerAiMessage.findMany({
    where: { sessionId },
    orderBy: { createdAt: "asc" },
    take: limit,
  })
  return messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    language: m.language,
    intent: m.intent,
    toolsCalled: m.toolsCalled ? safeParse(m.toolsCalled, []) : [],
    reasoningTrace: m.reasoningTrace,
    feedback: m.feedback,
    feedbackNote: m.feedbackNote,
    createdAt: m.createdAt.toISOString(),
  }))
}

export async function deleteConsumerSession(consumerId: string, sessionId: string): Promise<void> {
  const session = await db.assetConsumerAiSession.findFirst({ where: { id: sessionId, consumerId }, select: { id: true } })
  if (!session) throw new Error("Session not found")
  await db.assetConsumerAiSession.delete({ where: { id: sessionId } })
}

export async function recordConsumerFeedback(consumerId: string, messageId: string, feedback: "up" | "down", note?: string): Promise<void> {
  const msg = await db.assetConsumerAiMessage.findFirst({ where: { id: messageId, consumerId }, select: { id: true } })
  if (!msg) throw new Error("Message not found")
  await db.assetConsumerAiMessage.update({
    where: { id: messageId },
    data: { feedback, feedbackNote: note ?? null },
  })
}

export async function getConsumerSuggestions(consumerId: string): Promise<string[]> {
  const ctx = await loadConsumerContext(consumerId)
  // Adapt suggestions based on consumer's activity
  if (ctx.recentInquiries.length === 0 && ctx.follows.length === 0) {
    // New consumer — show discovery suggestions
    return [
      "Find electronics stores near me",
      "Show restaurants near me",
      "Compare prices of popular products",
      "Find medical stores near me",
      "Show salons near me",
      "Recommend businesses I'd like",
    ]
  }
  // Active consumer — show engagement suggestions
  const city = ctx.consumer.city || "your city"
  return [
    `Find businesses near me in ${city}`,
    "Show my orders",
    "Show my loyalty points",
    "Compare products across businesses",
    "Recommend businesses I'd like",
    "Track my most recent order",
  ]
}

// ─── Feature 4: Session Recovery — get the most recent session for auto-resume ─
export async function getMostRecentSession(consumerId: string): Promise<{ id: string; language: string; lastMessageAt: string } | null> {
  const session = await db.assetConsumerAiSession.findFirst({
    where: { consumerId, isActive: true },
    orderBy: { lastMessageAt: "desc" },
    select: { id: true, language: true, lastMessageAt: true },
  })
  if (!session) return null
  return {
    id: session.id,
    language: session.language,
    lastMessageAt: session.lastMessageAt.toISOString(),
  }
}
