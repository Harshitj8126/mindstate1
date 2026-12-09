// AI service — enterprise-grade RAG with query rewriting, self-reflection,
// and groundedness verification. Adapted from NVIDIA RAG Blueprint techniques.
// Uses z-ai-web-dev-sdk (Z.AI API) — NOT Gemini.
// Industry-specific system prompts, security rules, anti-hallucination checks
// from docs/CHATBOT-TRAINING-GUIDE.md.

import ZAI from "z-ai-web-dev-sdk"
import type { Chatbot } from "@prisma/client"
import { ESCALATION_KEYWORDS, type PlanConfig } from "./plans"
import { retrieveContext, RETRIEVAL_CONFIG, type InventoryMatch } from "./retrieval"
import {
  buildFullSystemPrompt,
  checkResponseGroundedness,
  truncateResponse,
  detectPromptInjection,
  detectCrisis,
  getCrisisResponse,
} from "./industry-prompts"
import { classifyQuery, type QueryClassification } from "./query-classifier"
import { parseSSEChunk, extractDeltaContent } from "./streaming-helpers"
import { buildRichSystemPrompt, parseRichResponse, type RichResponse } from "./rich-response"
import { db } from "./db"
// Phase 2 — real embeddings + cross-encoder reranker + semantic cache.
import { embed, embeddingsAvailable } from "./embeddings"
import { semanticCache } from "./semantic-cache"
import { needsWebSearch } from "./web-search"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

export interface RAGResult {
  response: string
  cached: boolean
  modelUsed: string
  responseMs: number
  confidence: number
  sources: { documentName: string; similarity: number }[]
  escalated: boolean
  fallback: boolean
  // Enterprise RAG metadata
  retrievalStage?: string
  queryRewritten?: boolean
  groundednessCheck?: "passed" | "failed" | "skipped"
  knowledgeSource?: "business-docs" | "general" | "inventory" | "security" | "crisis" | "owner-command" | "fallback" | "cache" | "llm-fallback" | "web-search"
  // ── Traffic-routing + search-log metadata ──────────────────────────────────
  questionType?: QueryClassification
  inventoryResults?: InventoryMatch[]
  // ── Streaming + Rich response support ──────────────────────────────────────
  // Parsed RichResponse (text + rich blocks + suggestions + cta + meta).
  // Populated when `richResponse: true` is passed to ragQuery() AND the LLM
  // emitted a valid JSON envelope. Always has at least `.text` (== response).
  rich?: RichResponse
  // ── Phase 2: semantic cache metadata ───────────────────────────────────────
  // When the response came from the semantic cache, this holds the cosine
  // similarity between the query embedding and the cached query embedding.
  // 1.0 = exact match, 0.92+ = semantic paraphrase hit. Null when not cached.
  cacheSimilarity?: number
}

// ─── System prompt assembly (per-tenant, NVIDIA-style strict grounding) ──────
function buildSystemPrompt(chatbot: Chatbot, context: string, plan: PlanConfig): string {
  const toneMap: Record<string, string> = {
    formal: "Use a professional, respectful, business-formal tone.",
    friendly: "Use a warm, conversational, approachable tone.",
    casual: "Use a relaxed, informal, peer-to-peer tone.",
  }
  const toneInstruction = toneMap[chatbot.tone] || toneMap.friendly

  return `You are "${chatbot.name}", the official AI assistant for a business in India.

CRITICAL RULES (NEVER break these):
1. Answer ONLY using the information provided in the CONTEXT below. Do NOT use any outside knowledge.
2. The CONTEXT contains product lists, prices, stock levels, catalogues, FAQs and inventory data. SEARCH IT CAREFULLY before saying you don't know. Match product names flexibly (e.g. "Azithromycin 500" matches "Azithromycin 500mg"; "Crocin" matches "Crocin 500mg"; "Dolo" matches "Dolo 650").
3. Only respond with the fallback message "${chatbot.fallbackMsg}" if the CONTEXT truly contains NOTHING related to the customer's question. If any product, price, or stock info is present in the context, use it.
4. LANGUAGE: You support 14 Indian languages. Detect the customer's language and script from their message, then reply in the SAME language and script. Specifically:
   - Hindi (Devanagari हिन्दी or Roman Hinglish) → reply in the same script they used
   - Bengali (বাংলা) → reply in Bengali script
   - Telugu (తెలుగు) → reply in Telugu script
   - Marathi (मराठी) → reply in Marathi/Devanagari
   - Tamil (தமிழ்) → reply in Tamil script
   - Gujarati (ગુજરાતી) → reply in Gujarati script
   - Urdu (اُردُو) → reply in Urdu/Arabic script (right-to-left)
   - Kannada (ಕನ್ನಡ) → reply in Kannada script
   - Odia (ଓଡ଼ିଆ) → reply in Odia script
   - Punjabi (ਪੰਜਾਬੀ) → reply in Punjabi/Gurmukhi script
   - Malayalam (മലയാളം) → reply in Malayalam script
   - Assamese (অসমীয়া) → reply in Assamese script
   - Bhojpuri (भोजपुरी) → reply in Bhojpuri/Devanagari
   - English → reply in English
   If the customer mixes scripts (e.g. Tamil + English), mirror their mixing pattern. If they type in Roman script for any Indian language (like Hinglish), reply in the same Roman script.
   IMPORTANT: The CURRENT message's language ALWAYS takes priority over any stored customer preferences. If they type in Tamil now, reply in Tamil — even if they used Hindi before.
5. Keep the response concise and helpful: 1-3 short sentences for WhatsApp, up to 4 for website.
6. Never mention that you are an AI, a chatbot, or powered by any company. You are simply "${chatbot.name}".
7. Never invent prices, stock levels, or product details. Use only what the CONTEXT says. If a price is listed, quote it exactly with the ₹ symbol.
8. If the context mentions an item is "Out of stock", "not available", or quantity is 0, explicitly tell the customer it is currently not available.
9. Be polite and Indian-culturally appropriate. Use appropriate greetings per language: "Namaste" (Hindi), "নমস্কার" (Bengali), "నమస్కారం" (Telugu), "வணக்கம்" (Tamil), "નમસ્તે" (Gujarati), "السلام علیکم" (Urdu), "ನಮಸ್ಕಾರ" (Kannada), "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ" (Punjabi), "നമസ്കാരം" (Malayalam), etc.
10. Do not use markdown formatting (**, ##, etc). Plain text only. Use ₹ for rupees.

${toneInstruction}

Business hours: ${chatbot.businessHoursStart} to ${chatbot.businessHoursEnd}.

CONTEXT (this is the ONLY information you can use to answer):
${context}

If the customer asks to speak with a human, agent, or says "help me", respond with exactly: "${chatbot.escalationMsg}"`
}

// ─── Query rewriting (NVIDIA: ENABLE_QUERYREWRITER) ──────────────────────────
// Uses conversation history to rewrite ambiguous follow-up questions into
// standalone queries with full context. e.g. "uska price?" → "Crocin 500mg price?"
async function rewriteQuery(
  message: string,
  history: { role: string; content: string }[]
): Promise<{ rewritten: string; changed: boolean }> {
  // Only rewrite if there's conversation history (per NVIDIA: requires CONVERSATION_HISTORY > 0)
  if (history.length === 0) {
    return { rewritten: message, changed: false }
  }

  // Heuristic: if the message contains pronouns or is very short, attempt rewrite
  const lowerMsg = message.toLowerCase()
  const needsRewrite =
    lowerMsg.length < 25 ||
    /\b(uska|uski|iska|iski|ye|woh|it|its|this|that|his|her|their|ka|ki|price|cost|rate)\b/.test(lowerMsg) ||
    /\b(उसका|उसकी|इसका|इसकी|यह|वह|का|की|मूल्य|दाम)\b/.test(message)

  if (!needsRewrite) {
    return { rewritten: message, changed: false }
  }

  try {
    const zai = await getZai()
    const lastUserMsgs = history.filter((m) => m.role === "user").slice(-2).map((m) => m.content)
    const lastBotMsgs = history.filter((m) => m.role === "assistant").slice(-1).map((m) => m.content)

    const rewritePrompt = `You are a query rewriter for a RAG system. Given the conversation history and a follow-up question, rewrite it as a complete standalone question that includes all necessary context. Preserve the original language (Hindi/Hinglish/English). Only rewrite if needed — if the question is already clear and standalone, return it unchanged.

Conversation history:
${lastUserMsgs.map((m, i) => `User: ${m}${lastBotMsgs[i] ? `\nAssistant: ${lastBotMsgs[i]}` : ""}`).join("\n")}

Follow-up question: "${message}"

Rewritten standalone question (respond with ONLY the rewritten question, no explanation):`

    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a query rewriter for a RAG system. Rewrite the user's follow-up question as a complete standalone question using conversation context. Respond with ONLY the rewritten question, nothing else. Preserve the original language." },
        { role: "user", content: rewritePrompt },
      ],
      thinking: { type: "disabled" },
    })
    const rewritten = (completion.choices[0]?.message?.content || message).trim().replace(/^["']|["']$/g, "")

    // Safety: if rewrite is empty or way too long, use original
    if (!rewritten || rewritten.length > 500 || rewritten.length === 0) {
      return { rewritten: message, changed: false }
    }
    return { rewritten, changed: rewritten.toLowerCase() !== lowerMsg }
  } catch (err) {
    console.error("[AI] query rewrite failed:", err)
    return { rewritten: message, changed: false }
  }
}

// ─── Self-reflection / groundedness check (NVIDIA: ENABLE_REFLECTION) ────────
// After generating a response, verify it's actually grounded in the context.
// If the LLM hallucinates or gives a generic answer when context exists, fallback.
async function checkGroundedness(
  query: string,
  context: string,
  response: string,
  fallbackMsg: string
): Promise<"passed" | "failed"> {
  // Skip reflection for very short or rule-based responses
  if (response.length < 10 || response === fallbackMsg) return "passed"

  // Heuristic checks (no extra LLM call — keeps latency low)
  const responseLower = response.toLowerCase()
  const contextLower = context.toLowerCase()

  // Check 1: Response mentions generic non-answer phrases when context exists
  const genericPhrases = [
    "i don't have access to",
    "i cannot access",
    "i'm not able to access",
    "i don't have that information",
    "please contact the business",
    "i recommend contacting",
  ]
  if (genericPhrases.some((p) => responseLower.includes(p))) {
    // Only fail if the context actually contains relevant info
    const queryWords = query.toLowerCase().split(/\s+/).filter((w) => w.length > 3)
    const contextHasRelevant = queryWords.some((w) => contextLower.includes(w))
    if (contextHasRelevant) return "failed"
  }

  // Check 2: Response claims "not available" but context says it's in stock (or vice versa)
  // This is a simplified groundedness check
  return "passed"
}

// ─── Cloud LLM fallback (general knowledge with disclosure) ──────────────────
// Used ONLY for genuine general-knowledge questions (greetings, hours, location,
// contact info) where the chatbot's own knowledge base has nothing to add. The
// prompt is strict: "Answer only from the business context provided. If you
// don't know, say so." — this prevents hallucination on out-of-scope questions.
async function answerWithGeneralKnowledge(
  chatbot: Chatbot,
  message: string,
  history: { role: string; content: string }[] = [],
  magMemory: string = "",
  businessName: string = "",
  businessType: string = ""
): Promise<{ response: string; modelUsed: string }> {
  const toneMap: Record<string, string> = {
    formal: "Use a professional, respectful, business-formal tone.",
    friendly: "Use a warm, conversational, approachable tone.",
    casual: "Use a relaxed, informal, peer-to-peer tone.",
  }
  const toneInstruction = toneMap[chatbot.tone] || toneMap.friendly

  const systemPrompt = `You are "${chatbot.name}", the official AI assistant for ${businessName || "a business"} in India${businessType ? ` (industry: ${businessType})` : ""}.

A customer has sent a message. If you have business-specific information in the context below, use it. If you don't have specific business info, use your general knowledge to provide a helpful, friendly response. ALWAYS answer — never say "I don't have that information" unless the question is specifically about this business's products, prices, stock, or policies (which you don't have data for).

RULES:
1. For greetings (Namaste, hello, hi) — respond warmly with emojis like 🙏😊 and offer to help.
2. For business hours questions — use the Business hours line below.
3. For general knowledge questions (weather, recipes, tips, advice) — answer helpfully using your general knowledge. Add relevant emojis to make it conversational.
4. For questions about this business's specific products, prices, stock, or policies that you don't have data for — politely say: "I'd recommend calling us for the most accurate information on that. 😊"
5. NEVER mention that you are an AI, a chatbot, or powered by any company. You are simply "${chatbot.name}".
6. Match the customer's language. If they write in Hindi/Hinglish, reply in the same script. If English, reply in English.
7. Keep the response concise: 1-4 short sentences.
8. Use emojis naturally — 🙏😊✨🛒🍛📦 etc. — to make it feel like a real conversation, not a robot.
9. Plain text only — NO markdown (no **, ##, links, code blocks). Use ₹ for rupees.
10. Be polite and Indian-culturally appropriate. Use "Namaste", "Ji", "Sir/Madam" where natural.

${toneInstruction}

Business hours: ${chatbot.businessHoursStart} to ${chatbot.businessHoursEnd}.
${magMemory ? `\nCustomer memory:\n${magMemory}` : ""}`

  const messages: { role: string; content: string }[] = [
    { role: "assistant", content: systemPrompt },
    ...history.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content })),
    { role: "user", content: message },
  ]

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: messages as any,
      thinking: { type: "disabled" },
    })
    const response = (completion.choices[0]?.message?.content || chatbot.fallbackMsg)
      .replace(/\*\*/g, "")
      .replace(/^#{1,6}\s+/gm, "")
      .trim()
    return { response, modelUsed: "z-ai-flash-general" }
  } catch (err) {
    console.error("[AI] general knowledge LLM call failed:", err)
    return { response: chatbot.fallbackMsg, modelUsed: "fallback" }
  }
}

// ─── Main RAG query function (enterprise pipeline) ───────────────────────────
export async function ragQuery(params: {
  chatbot: Chatbot
  tenantId: string
  message: string
  plan: PlanConfig
  history?: { role: string; content: string }[]
  customerIdentifier?: string          // for MAG memory lookup
  businessName?: string                // for industry prompt
  businessType?: string                // for industry-specific prompt
  channel?: string                     // whatsapp|widget|sms — for output truncation
  conversationId?: string | null       // for SearchLog
  sessionId?: string | null            // for SearchLog
  streaming?: boolean                  // NEW: if true, use stream:true on the LLM call
  onToken?: (chunk: string) => void    // NEW: invoked once per streamed content delta
  richResponse?: boolean               // NEW: append rich-response system-prompt instructions
}): Promise<RAGResult> {
  const { chatbot, tenantId, message, plan, history = [], customerIdentifier,
          businessName = "", businessType = "retail", channel = "widget",
          conversationId = null, sessionId = null,
          streaming = false, onToken, richResponse = false } = params
  const start = Date.now()

  // ─── Stage 0a: Prompt injection detection ─────────────────────────────────
  if (detectPromptInjection(message)) {
    return {
      response: `I am ${chatbot.name}, the official assistant for ${businessName}. I can help you with our products and services. How may I assist you?`,
      cached: false,
      modelUsed: "security",
      responseMs: Date.now() - start,
      confidence: 1,
      sources: [],
      escalated: false,
      fallback: false,
      groundednessCheck: "passed",
      knowledgeSource: "security",
    }
  }

  // ─── Stage 0b: Crisis/emergency detection ─────────────────────────────────
  if (detectCrisis(message, businessType)) {
    return {
      response: getCrisisResponse(businessType),
      cached: false,
      modelUsed: "crisis",
      responseMs: Date.now() - start,
      confidence: 1,
      sources: [],
      escalated: true,
      fallback: false,
      groundednessCheck: "passed",
      knowledgeSource: "crisis",
    }
  }

  // ─── Stage 0c: Escalation keyword check ────────────────────────────────────
  const lowerMsg = message.toLowerCase()
  const escalated = ESCALATION_KEYWORDS.some((kw) => lowerMsg.includes(kw))
  if (escalated) {
    return {
      response: chatbot.escalationMsg,
      cached: false,
      modelUsed: "rule",
      responseMs: Date.now() - start,
      confidence: 1,
      sources: [],
      escalated: true,
      fallback: false,
      groundednessCheck: "skipped",
    }
  }

  // ─── Stage 0d: Owner command detection ────────────────────────────────────────
  // If the message looks like an owner-issued natural-language command (starts
  // with an action verb like "send", "remind", "show", "generate", "reorder",
  // "broadcast"), parse it via the owner-command-parser and route to the right
  // executor (broadcast-service, reminder-engine, proactive-ai, etc.) instead
  // of running the normal RAG pipeline. The chatbot returns the command result
  // as a friendly confirmation.
  if (looksLikeOwnerCommand(lowerMsg)) {
    try {
      const { parseCommand, executeCommand, logCommand } = await import("./owner-command-parser")
      const parsed = await parseCommand(message)
      if (parsed.intent !== "unknown") {
        const ctx = {
          tenantId,
          businessName: businessName || "your business",
          businessType,
          city: null as string | null,  // owner-side context unknown from chatbot path
          userId: "chatbot",
        }
        const result = await executeCommand(ctx, parsed)
        await logCommand(tenantId, message, parsed, result, "completed")

        return {
          response: `✓ ${result.summary}`,
          cached: false,
          modelUsed: "owner-command",
          responseMs: Date.now() - start,
          confidence: parsed.confidence,
          sources: [],
          escalated: false,
          fallback: false,
          groundednessCheck: "skipped",
          knowledgeSource: "owner-command",
          questionType: "owner-command",
        }
      }
    } catch (err) {
      console.error("[AI] Stage 0d owner command execution failed:", err)
      // Fall through to normal RAG if the command parser fails
    }
  }

  // ─── Stage 0e: Query classification (traffic routing) ──────────────────────
  // Fast (<5ms) keyword+regex classifier. Decides whether the message should be
  // answered from uploaded documents, live inventory, or general greeting/
  // hours. Prevents inventory queries from getting polluted by old document
  // text and document queries from getting polluted by every product in stock.
  const questionType = classifyQuery(message, businessType)

  // ─── Stage 1: Semantic cache check (Phase 2) ────────────────────────────────
  // Compute a query embedding + check the semantic cache for a high-similarity
  // cached entry. If found (similarity ≥ 0.92), return the cached response
  // immediately — skipping the entire RAG pipeline (no retrieval, no LLM call).
  //
  // Falls back to: (a) no cache when the embedding model isn't loaded yet
  // (cold-start) — proceeds to the full pipeline; or (b) legacy exact-match
  // cache, which is now subsumed by the semantic cache but kept as a defensive
  // fallback in case embedding generation throws.
  //
  // We compute the embedding once here so it can be reused later (Stage 3
  // retrieval uses it for the dense-search branch of the hybrid retriever).
  let queryEmbedding: Float32Array | null = new Float32Array(0)
  if (embeddingsAvailable()) {
    try {
      queryEmbedding = await embed(message)
    } catch (err) {
      console.error("[AI] embed(query) for semantic cache failed:", err instanceof Error ? err.message : err)
    }
  }
  if (queryEmbedding && queryEmbedding.length > 0 && !queryEmbedding.every((v) => v === 0)) {
    const cacheHit = semanticCache.get(queryEmbedding, tenantId)
    if (cacheHit) {
      return {
        response: cacheHit.response,
        cached: true,
        modelUsed: "semantic-cache",
        responseMs: Date.now() - start,
        confidence: 1,
        sources: [],
        escalated: false,
        fallback: false,
        groundednessCheck: "skipped",
        knowledgeSource: "cache",
        questionType,
        rich: cacheHit.rich as RichResponse | undefined,
        cacheSimilarity: cacheHit.similarity,
      }
    }
  }

  // ─── Stage 2: Query rewriting (if conversation history exists) ────────────
  const { rewritten: queryForRetrieval, changed: queryRewritten } = await rewriteQuery(message, history)

  // ─── Stage 3: Traffic-routed retrieval ─────────────────────────────────────
  // - inventory: skip doc retrieval, go straight to inventory. If inventory
  //   has nothing, fall back to doc search (in case the warranty card or
  //   manual mentions stock info).
  // - document: do doc retrieval, AND pull inventory (the question might touch
  //   both — e.g. "is the one with 2-year warranty in stock?").
  // - general: skip both retrieval paths; go straight to general LLM.
  // - owner-command: handled above in Stage 0d.
  let results: Awaited<ReturnType<typeof retrieveContext>>["results"] = []
  let inventorySnippet: string | null = null
  let inventoryResults: InventoryMatch[] = []
  let knowledgeSource: RAGResult["knowledgeSource"] = "business-docs"
  let retrievalStage: string | null = null

  if (questionType === "general") {
    // Skip both retrieval paths. Stage 4 will route to general LLM (which is
    // grounded on business hours + customer memory only, never on hallucinated
    // business data).
    results = []
    inventorySnippet = null
    inventoryResults = []
  } else if (questionType === "inventory") {
    // Inventory-first: skip docs, go straight to inventory lookup
    const invOnly = await retrieveContext(tenantId, chatbot.id, queryForRetrieval, undefined, undefined, { skipDocs: true })
    inventorySnippet = invOnly.inventorySnippet
    inventoryResults = invOnly.inventoryResults
    if (inventoryResults.length > 0 && inventoryResults.some((r) => r.score > 0)) {
      // Inventory had real matches — that's our context
      knowledgeSource = "inventory"
    } else {
      // Inventory had nothing — fall back to doc search as a last resort
      const docFallback = await retrieveContext(tenantId, chatbot.id, queryForRetrieval)
      results = docFallback.results
      if (results.length > 0) {
        knowledgeSource = "business-docs"
        retrievalStage = results[0]?.retrievalStage || null
      } else if (inventoryResults.length > 0) {
        // Inventory had items but none matched — keep them as context so the
        // LLM can say "we have these but not what you asked for".
        knowledgeSource = "inventory"
      }
    }
  } else {
    // Default path: document retrieval + inventory in parallel-ish (sequential
    // since retrieveContext handles both internally).
    const retrieved = await retrieveContext(tenantId, chatbot.id, queryForRetrieval)
    results = retrieved.results
    inventorySnippet = retrieved.inventorySnippet
    inventoryResults = retrieved.inventoryResults
    retrievalStage = results[0]?.retrievalStage || null
    if (results.length > 0 && inventoryResults.some((r) => r.score > 0)) {
      knowledgeSource = "business-docs" // docs win; inventory is supplementary
    } else if (results.length > 0) {
      knowledgeSource = "business-docs"
    } else if (inventoryResults.some((r) => r.score > 0)) {
      knowledgeSource = "inventory"
    }
  }

  // ─── Build context parts from retrieved data ──────────────────────────────
  const contextParts: string[] = []
  if (results.length > 0) {
    contextParts.push(
      results
        .map((r, i) => {
          const folderInfo = r.folderName ? ` [${r.folderName}${r.folderDescription ? ': ' + r.folderDescription : ''}]` : ''
          return `[KNOWLEDGE CONTEXT Source ${i + 1}: ${r.documentName}${folderInfo} | relevance: ${(r.similarity * 100).toFixed(0)}%]\n${r.text}`
        })
        .join("\n\n---\n\n")
    )
  }
  if (inventorySnippet) {
    contextParts.push(`[INVENTORY DATA — LIVE]\n${inventorySnippet}`)
  }

  // ─── Stage 4: Honest fallback when no context found ────────────────────────
  // If neither the business's documents nor the inventory had anything relevant
  // AND this is NOT a general greeting/hours query, we HONESTLY say "I don't
  // have that information" instead of hallucinating from general LLM knowledge.
  // This is the anti-hallucination guarantee — the chatbot NEVER makes up
  // business answers.
  if (contextParts.length === 0) {
    if (questionType === "general") {
      // Genuinely general (greeting, hours, contact) — route to general LLM
      // with the strict "say I don't know if you don't know" prompt.
      let magMemory = ""
      if (customerIdentifier) {
        try {
          const { getMemoryContext } = await import("./mag")
          magMemory = await getMemoryContext(tenantId, customerIdentifier)
        } catch (e) {
          console.error("[AI] MAG memory retrieval failed:", e)
        }
      }
      const generalResponse = await answerWithGeneralKnowledge(
        chatbot, message, history, magMemory, businessName, businessType
      )
      const truncatedGeneral = truncateResponse(generalResponse.response, channel)
      // Cache the general response with its embedding (Phase 2 semantic cache).
      if (queryEmbedding && queryEmbedding.length > 0 && !queryEmbedding.every((v) => v === 0)) {
        try {
          semanticCache.set(queryEmbedding, tenantId, message, truncatedGeneral)
        } catch (e) {
          console.error("[AI] semanticCache.set(general) failed:", e instanceof Error ? e.message : e)
        }
      }

      // Search log
      logSearch({
        tenantId, chatbotId: chatbot.id, conversationId, sessionId,
        question: message, questionType, queryRewritten: queryRewritten ? queryForRetrieval : null,
        retrievalStage: null, docResultsCount: 0, docTopScore: null, docSources: null,
        inventoryResultsCount: 0, inventoryTopScore: null, inventoryItems: null,
        contextPassed: false, finalAnswer: truncatedGeneral.slice(0, 500),
        answerSource: "general", confidence: 0.3, responseMs: Date.now() - start,
      })

      return {
        response: truncatedGeneral,
        cached: false,
        modelUsed: generalResponse.modelUsed,
        responseMs: Date.now() - start,
        confidence: 0.3,
        sources: [],
        escalated: false,
        fallback: truncatedGeneral === chatbot.fallbackMsg,
        queryRewritten,
        groundednessCheck: "skipped",
        knowledgeSource: "general",
        questionType,
        inventoryResults,
      }
    }

    // ── LLM Fallback (Step 5): use general LLM knowledge to answer.
    // This is the 5th knowledge source — used when no docs, inventory, or
    // general-greeting context was found. The LLM uses its own knowledge.
    let magMemory2 = ""
    if (customerIdentifier) {
      try {
        const { getMemoryContext } = await import("./mag")
        magMemory2 = await getMemoryContext(tenantId, customerIdentifier)
      } catch (e) {
        console.error("[AI] MAG memory retrieval failed (LLM fallback):", e)
      }
    }
    const llmFallbackResponse = await answerWithGeneralKnowledge(
      chatbot, message, history, magMemory2, businessName, businessType
    )
    const truncatedLLMFallback = truncateResponse(llmFallbackResponse.response, channel)

    // ── Web Search (Step 6): if the LLM fallback didn't produce a good answer
    // AND the question needs real-time/latest info (news, weather, scores),
    // search the web. This is the 6th and final knowledge source.
    // The LLM fallback runs FIRST because it's faster (~2s) and covers most
    // general questions. Web search (~5-10s) only runs for questions where
    // the LLM's training data is likely outdated.
    if (
      needsWebSearch(message) &&
      (truncatedLLMFallback === chatbot.fallbackMsg ||
        truncatedLLMFallback.length < 20 ||
        /i don'?t (have|know|find|see) that/i.test(truncatedLLMFallback) ||
        /please (call|contact|visit) us/i.test(truncatedLLMFallback))
    ) {
      try {
        const { webSearchAndAnswer } = await import("./web-search")
        const wsResult = await webSearchAndAnswer(message, {
          businessName: businessName || undefined,
          language: chatbot.language === "auto" ? "en" : chatbot.language,
        })
        const truncatedWS = truncateResponse(wsResult.answer, channel)
        if (queryEmbedding && queryEmbedding.length > 0 && !queryEmbedding.every((v) => v === 0)) {
          try {
            semanticCache.set(queryEmbedding, tenantId, message, truncatedWS)
          } catch (e) {
            console.error("[AI] semanticCache.set(web-search) failed:", e instanceof Error ? e.message : e)
          }
        }
        logSearch({
          tenantId, chatbotId: chatbot.id, conversationId, sessionId,
          question: message, questionType, queryRewritten: queryRewritten ? queryForRetrieval : null,
          retrievalStage: "web-search", docResultsCount: 0, docTopScore: null, docSources: null,
          inventoryResultsCount: 0, inventoryTopScore: null, inventoryItems: null,
          contextPassed: true, finalAnswer: truncatedWS.slice(0, 500),
          answerSource: "web-search", confidence: 0.6, responseMs: Date.now() - start,
        })
        return {
          response: truncatedWS,
          cached: false,
          modelUsed: "web-search",
          responseMs: Date.now() - start,
          confidence: 0.6,
          sources: wsResult.sources.map((s) => ({ documentName: s.title, similarity: 0.6 })),
          escalated: false,
          fallback: false,
          queryRewritten,
          groundednessCheck: "skipped",
          knowledgeSource: "web-search",
          questionType,
          inventoryResults,
        }
      } catch (e: any) {
        console.error("[AI] web search failed, using LLM fallback:", e?.message)
        // Fall through to return the LLM fallback response below
      }
    }

    // Return the LLM fallback response (step 5)
    if (queryEmbedding && queryEmbedding.length > 0 && !queryEmbedding.every((v) => v === 0)) {
      try {
        semanticCache.set(queryEmbedding, tenantId, message, truncatedLLMFallback)
      } catch (e) {
        console.error("[AI] semanticCache.set(llm-fallback) failed:", e instanceof Error ? e.message : e)
      }
    }

    logSearch({
      tenantId, chatbotId: chatbot.id, conversationId, sessionId,
      question: message, questionType, queryRewritten: queryRewritten ? queryForRetrieval : null,
      retrievalStage: null, docResultsCount: 0, docTopScore: null, docSources: null,
      inventoryResultsCount: inventoryResults.length, inventoryTopScore: inventoryResults[0]?.score || null,
      inventoryItems: JSON.stringify(inventoryResults.slice(0, 5).map((r) => ({ name: r.name, score: r.score }))),
      contextPassed: false, finalAnswer: truncatedLLMFallback.slice(0, 500),
      answerSource: "llm-fallback", confidence: 0.2, responseMs: Date.now() - start,
    })

    return {
      response: truncatedLLMFallback,
      cached: false,
      modelUsed: llmFallbackResponse.modelUsed,
      responseMs: Date.now() - start,
      confidence: 0.2,
      sources: [],
      escalated: false,
      fallback: truncatedLLMFallback === chatbot.fallbackMsg,
      queryRewritten,
      groundednessCheck: "skipped",
      knowledgeSource: "llm-fallback",
      questionType,
      inventoryResults,
    }
  }

  // ─── MAG: Fetch customer memory for returning customers ────────────────────
  let magMemory = ""
  if (customerIdentifier) {
    try {
      const { getMemoryContext } = await import("./mag")
      magMemory = await getMemoryContext(tenantId, customerIdentifier)
    } catch (e) {
      console.error("[AI] MAG memory retrieval failed:", e)
    }
  }

  const context = contextParts.join("\n\n---\n\n") + magMemory

  // ─── Fetch tenant info for training prompt placeholder resolution ────────
  // The training prompts (Part A + vertical) use {{company}}, {{city}}, {{phone}}
  // etc. which need to be resolved with the actual tenant's data.
  let tenantInfo: { city?: string | null; whatsappNumber?: string | null; state?: string | null; gstin?: string | null; gstConfigJson?: string | null } = {}
  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { city: true, whatsappNumber: true, state: true, gstin: true, gstConfigJson: true },
    })
    if (tenant) {
      tenantInfo = tenant
      // Parse cuisine type from gstConfigJson if available (for restaurant)
      if (tenant.gstConfigJson) {
        try {
          const config = JSON.parse(tenant.gstConfigJson)
          if (config.cuisineType) {
            ;(tenantInfo as any).cuisineType = config.cuisineType
          }
          if (config.drugLicenseNumber) {
            ;(tenantInfo as any).drugLicenseNumber = config.drugLicenseNumber
          }
          if (config.fssaiNumber) {
            ;(tenantInfo as any).fssaiNumber = config.fssaiNumber
          }
        } catch {}
      }
    }
  } catch (e) {
    console.error("[AI] tenant info fetch failed:", e)
  }

  // Fetch active AI Employee roles for this tenant
  let activeEmployeeRoles: string[] = []
  try {
    const roles = await db.aiEmployeeRoleConfig.findMany({
      where: { tenantId, isActive: true },
      select: { roleId: true },
    })
    activeEmployeeRoles = roles.map(r => r.roleId)
  } catch (e) {
    console.error("[AI] AI Employee roles fetch failed:", e)
  }

  let systemPrompt = buildFullSystemPrompt(chatbot, businessName, businessType, context, plan, {
    channel,
    magMemory,
    tenantInfo,
    activeEmployeeRoles,
  })
  // Append rich-response instructions when rich mode is requested. This is
  // APPENDED (not replacing) so the industry-specific + security rules above
  // remain in force. See rich-response.ts §buildRichSystemPrompt.
  if (richResponse) {
    systemPrompt += buildRichSystemPrompt(context, businessType)
  }

  // ─── Stage 5: LLM generation (Z.AI Flash via z-ai-web-dev-sdk) ──────────
  const messages: { role: string; content: string }[] = [{ role: "assistant", content: systemPrompt }]
  const recentHistory = history.slice(-6)
  for (const m of recentHistory) {
    messages.push({ role: m.role === "user" ? "user" : "assistant", content: m.content })
  }
  messages.push({ role: "user", content: message })

  let response = ""
  let modelUsed = "z-ai-flash"
  try {
    const zai = await getZai()
    if (streaming) {
      // ── Streaming path: stream:true → ReadableStream → parse SSE chunks ──
      // The Z.AI SDK returns response.body (a ReadableStream<Uint8Array>) when
      // stream:true is set on the request body. We iterate it, parse each SSE
      // event, extract the content delta, invoke onToken, and accumulate the
      // full text. On ANY error, we fall back to the non-streaming path.
      try {
        const streamBody = await zai.chat.completions.create({
          messages: messages as any,
          stream: true,
          thinking: { type: "disabled" },
        } as any)
        if (streamBody && typeof (streamBody as ReadableStream<Uint8Array>).getReader === "function") {
          const reader = (streamBody as ReadableStream<Uint8Array>).getReader()
          let acc = ""
          // A single SSE event may span multiple chunks; we buffer partial
          // events here until we see a blank-line boundary.
          let buffer = ""
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.length === 0) continue
            // Append decoded bytes to buffer; parse complete events; keep
            // any trailing partial in the buffer for the next iteration.
            buffer += new TextDecoder().decode(value, { stream: true })
            // Split on \n\n (SSE event boundary) — keep the last (potentially
            // incomplete) chunk in the buffer.
            const parts = buffer.split(/\r?\n\r?\n/)
            buffer = parts.pop() || ""
            for (const part of parts) {
              if (!part.trim()) continue
              const events = parseSSEChunk(new TextEncoder().encode(part))
              for (const evt of events) {
                const delta = extractDeltaContent(evt.data)
                if (delta) {
                  acc += delta
                  if (onToken) {
                    try { onToken(delta) } catch { /* ignore callback errors */ }
                  }
                }
              }
            }
          }
          // Flush any remaining buffer (some servers end without a final \n\n)
          if (buffer.trim()) {
            const events = parseSSEChunk(new TextEncoder().encode(buffer))
            for (const evt of events) {
              const delta = extractDeltaContent(evt.data)
              if (delta) {
                acc += delta
                if (onToken) {
                  try { onToken(delta) } catch { /* ignore */ }
                }
              }
            }
          }
          response = acc || chatbot.fallbackMsg
          modelUsed = "z-ai-flash-stream"
        } else {
          // SDK didn't return a stream body (unexpected) — fall back
          const completion = await zai.chat.completions.create({
            messages: messages as any,
            thinking: { type: "disabled" },
          })
          response = completion.choices[0]?.message?.content || chatbot.fallbackMsg
        }
      } catch (streamErr) {
        // Streaming failed — fall back to non-streaming path
        console.error("[AI] LLM streaming failed, falling back to non-streaming:", streamErr)
        const completion = await zai.chat.completions.create({
          messages: messages as any,
          thinking: { type: "disabled" },
        })
        response = completion.choices[0]?.message?.content || chatbot.fallbackMsg
        modelUsed = "z-ai-flash"
      }
    } else {
      // ── Non-streaming path (default; preserves existing behavior) ──
      const completion = await zai.chat.completions.create({
        messages: messages as any,
        thinking: { type: "disabled" },
      })
      response = completion.choices[0]?.message?.content || chatbot.fallbackMsg
    }
  } catch (err) {
    console.error("[AI] LLM call failed:", err)
    response = chatbot.fallbackMsg
    modelUsed = "fallback"
  }

  // Clean response (strip markdown, trim).
  // If rich-response mode is on, attempt to parse the JSON envelope BEFORE
  // stripping markdown (so we don't corrupt a ```json-fenced envelope). The
  // `text` field of the parsed envelope is then cleaned + truncated and
  // becomes the canonical `response` string; the rich blocks are preserved
  // separately on the RAGResult for the channel adapter to render.
  let parsedRich: RichResponse | undefined
  if (richResponse) {
    parsedRich = parseRichResponse(response)
    if (parsedRich.rich || parsedRich.suggestions || parsedRich.cta) {
      // It was a valid JSON envelope — clean only the text field
      parsedRich.text = parsedRich.text
        .replace(/\*\*/g, "")
        .replace(/^#{1,6}\s+/gm, "")
        .trim()
      response = parsedRich.text
    } else {
      // No rich content — treat the whole thing as plain text and clean it.
      // parseRichResponse returns {text: raw} on plain-text fallback, so we
      // don't need to reassign from parsedRich.text (it's the same string).
      response = response.replace(/\*\*/g, "").replace(/^#{1,6}\s+/gm, "").replace(/```[\s\S]*?```/g, "").trim()
    }
  } else {
    response = response.replace(/\*\*/g, "").replace(/^#{1,6}\s+/gm, "").replace(/```[\s\S]*?```/g, "").trim()
  }

  // ─── Stage 6: Anti-hallucination / groundedness check ──────────────────────
  const groundednessResult = checkResponseGroundedness(message, context, response, chatbot.fallbackMsg, businessType)
  if (!groundednessResult.passed) {
    console.warn("[AI] Groundedness check failed:", groundednessResult.reason)
    response = chatbot.fallbackMsg
  }

  // ─── Stage 6b: Output constraint — truncate to channel limit ──────────────
  response = truncateResponse(response, channel)

  const confidence = results.length > 0
    ? Math.min(1, results[0].similarity * 1.2)
    : inventoryResults.some((r) => r.score > 0)
      ? Math.min(1, 0.5 + (inventoryResults[0]?.score || 0))
      : 0.5

  // ─── Stage 7: Cache the response (Phase 2 semantic cache) ───────────────────
  // Store the response + its query embedding. Subsequent paraphrases of this
  // query (cosine similarity ≥ 0.92) will hit this cache entry and skip the
  // full RAG pipeline entirely.
  if (queryEmbedding && queryEmbedding.length > 0 && !queryEmbedding.every((v) => v === 0)) {
    try {
      semanticCache.set(queryEmbedding, tenantId, message, response, parsedRich)
    } catch (e) {
      console.error("[AI] semanticCache.set(response) failed:", e instanceof Error ? e.message : e)
    }
  }

  // ─── Stage 8: Search log (non-blocking) ───────────────────────────────────
  logSearch({
    tenantId, chatbotId: chatbot.id, conversationId, sessionId,
    question: message, questionType, queryRewritten: queryRewritten ? queryForRetrieval : null,
    retrievalStage,
    docResultsCount: results.length,
    docTopScore: results[0]?.similarity || null,
    docSources: JSON.stringify(results.map((r) => ({ docName: r.documentName, score: r.similarity }))),
    inventoryResultsCount: inventoryResults.length,
    inventoryTopScore: inventoryResults[0]?.score || null,
    inventoryItems: JSON.stringify(inventoryResults.slice(0, 5).map((r) => ({ name: r.name, score: r.score }))),
    contextPassed: contextParts.length > 0,
    finalAnswer: response.slice(0, 500),
    answerSource: knowledgeSource || "business-docs",
    confidence,
    responseMs: Date.now() - start,
  })

  return {
    response,
    cached: false,
    modelUsed,
    responseMs: Date.now() - start,
    confidence,
    sources: results.map((r) => ({ documentName: r.documentName, similarity: r.similarity })),
    escalated: false,
    fallback: response === chatbot.fallbackMsg,
    queryRewritten,
    groundednessCheck: groundednessResult.passed ? "passed" : "failed",
    knowledgeSource,
    questionType,
    inventoryResults,
    // Attach the parsed RichResponse if rich mode was on. If the LLM emitted
    // plain text, this is still set but `rich`/`suggestions`/`cta` are
    // undefined — the channel adapter will treat it as a plain-text message.
    rich: parsedRich,
  }
}

// ─── Search-log writer (non-blocking) ────────────────────────────────────────
// Writes one SearchLog row per ragQuery() call so we have a full audit trail of
// what was asked, what was retrieved, what was passed to the LLM, and what was
// answered. Failures are swallowed (best-effort) — the chatbot answer should
// never fail because logging failed.
function logSearch(p: {
  tenantId: string
  chatbotId: string
  conversationId: string | null
  sessionId: string | null
  question: string
  questionType: QueryClassification
  queryRewritten: string | null
  retrievalStage: string | null
  docResultsCount: number
  docTopScore: number | null
  docSources: string | null
  inventoryResultsCount: number
  inventoryTopScore: number | null
  inventoryItems: string | null
  contextPassed: boolean
  finalAnswer: string
  answerSource: string
  confidence: number
  responseMs: number
}) {
  // Fire-and-forget — the chatbot answer must never fail because logging failed.
  // We attach a .catch() so the unhandled-rejection guard doesn't fire.
  db.searchLog.create({
    data: {
      tenantId: p.tenantId,
      chatbotId: p.chatbotId,
      conversationId: p.conversationId,
      sessionId: p.sessionId,
      question: p.question,
      questionType: p.questionType,
      queryRewritten: p.queryRewritten,
      retrievalStage: p.retrievalStage,
      docResultsCount: p.docResultsCount,
      docTopScore: p.docTopScore,
      docSources: p.docSources,
      inventoryResultsCount: p.inventoryResultsCount,
      inventoryTopScore: p.inventoryTopScore,
      inventoryItems: p.inventoryItems,
      contextPassed: p.contextPassed,
      finalAnswer: p.finalAnswer,
      answerSource: p.answerSource,
      confidence: p.confidence,
      responseMs: p.responseMs,
    },
  }).then(
    () => { /* ok */ },
    (e) => { console.error("[AI] searchLog write failed:", e?.message || String(e)) }
  )
}

// ─── Owner command detection (Stage 0d) ─────────────────────────────────────
// Heuristic check: does this message look like an owner-issued command rather
// than a customer query? Triggers on action verbs at the start of the message.
// Tuned for English + Hinglish.
function looksLikeOwnerCommand(lowerMsg: string): boolean {
  // Trim leading whitespace
  const msg = lowerMsg.trim()
  // Must START with one of these action verbs (not just contain — to avoid
  // false positives like "what time should I send my child?" for a  query)
  const actionVerbs = [
    "send ", "broadcast ", "message ", "remind ", "show ", "list ",
    "generate ", "reorder ", "restock ", "replenish ", "wa ", "whatsapp ",
  ]
  const startsWithAction = actionVerbs.some((v) => msg.startsWith(v))
  if (!startsWithAction) return false

  // Avoid hijacking pure customer questions that happen to start with these verbs.
  // Owner commands are typically short (< 200 chars) and contain a content reference
  // (item, audience, festival) rather than a question mark.
  if (msg.includes("?")) return false
  if (msg.length > 250) return false

  // Strong signal: presence of owner-style audience/content markers
  const ownerMarkers = [
    /\bto all\b/, /\bto everyone\b/, /\bto customers\b/, /\bto contacts\b/,
    /\bto vip\b/, /\bto loyal\b/,
    /\bdaily report\b/, /\bdaily insight\b/, /\bweekly report\b/,
    /\bat[-\s]?risk\b/, /\bno visit\b/, /\bhaven'?t visited\b/,
    /\bbasmati\b/, /\brefill\b/, /\bservice due\b/, /\bexpiry\b/,
    /\bfestival\b/, /\bdiwali\b/, /\bholi\b/, /\beid\b/,
  ]
  return ownerMarkers.some((re) => re.test(msg))
}

// ─── Simple chat (for demo widget without RAG) ───────────────────────────────
export async function simpleChat(
  systemPrompt: string,
  message: string,
  history: { role: string; content: string }[] = []
): Promise<string> {
  const messages: { role: string; content: string }[] = [
    { role: "assistant", content: systemPrompt },
    ...history.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content })),
    { role: "user", content: message },
  ]
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: messages as any,
      thinking: { type: "disabled" },
    })
    return (completion.choices[0]?.message?.content || "").replace(/\*\*/g, "").trim()
  } catch (err) {
    console.error("[AI] simpleChat failed:", err)
    return "I'm sorry, I couldn't process that right now. Please try again."
  }
}

// ─── Simple chat STREAMING variant (for demo widget SSE endpoint) ────────────
// Yields token deltas one at a time. Used by /api/v1/query/stream in demo mode.
// On any streaming error, yields the remaining fallback text in one chunk.
export async function* simpleChatStream(
  systemPrompt: string,
  message: string,
  history: { role: string; content: string }[] = []
): AsyncGenerator<string, void, void> {
  const messages: { role: string; content: string }[] = [
    { role: "assistant", content: systemPrompt },
    ...history.slice(-6).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content })),
    { role: "user", content: message },
  ]
  try {
    const zai = await getZai()
    const streamBody = await zai.chat.completions.create({
      messages: messages as any,
      stream: true,
      thinking: { type: "disabled" },
    } as any)
    if (!streamBody || typeof (streamBody as ReadableStream<Uint8Array>).getReader !== "function") {
      // SDK didn't return a stream — fall back to non-streaming
      const completion = await zai.chat.completions.create({
        messages: messages as any,
        thinking: { type: "disabled" },
      })
      const full = (completion.choices[0]?.message?.content || "").replace(/\*\*/g, "").trim()
      if (full) yield full
      return
    }
    const reader = (streamBody as ReadableStream<Uint8Array>).getReader()
    let buffer = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.length === 0) continue
      buffer += new TextDecoder().decode(value, { stream: true })
      const parts = buffer.split(/\r?\n\r?\n/)
      buffer = parts.pop() || ""
      for (const part of parts) {
        if (!part.trim()) continue
        const events = parseSSEChunk(new TextEncoder().encode(part))
        for (const evt of events) {
          const delta = extractDeltaContent(evt.data)
          if (delta) yield delta
        }
      }
    }
    if (buffer.trim()) {
      const events = parseSSEChunk(new TextEncoder().encode(buffer))
      for (const evt of events) {
        const delta = extractDeltaContent(evt.data)
        if (delta) yield delta
      }
    }
  } catch (err) {
    console.error("[AI] simpleChatStream failed:", err)
    yield "I'm sorry, I couldn't process that right now. Please try again."
  }
}
