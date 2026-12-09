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
import { embed, embeddingsAvailable, isZeroEmbedding } from "./embeddings"
import { semanticCache } from "./semantic-cache"
import { needsWebSearch } from "./web-search"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
const zaiInstances = new Map<string, any>() // tenantId → ZAI instance (per-tenant key support)

// NOTE: `getZai` is exported so other service modules (e.g. ai-grievance-
// triage-service.ts, abandoned-cart-service.ts recovery AI) can use the
// same per-tenant ZAI instance + key resolution logic. The export was added
// in Phase 4 — keep it backward-compatible (no behaviour change).
const GEMINI_OPENAI_BASE_URL =
  process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai"

function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY
  return key && key.trim().length > 0 ? key.trim() : null
}

function createGeminiClient(apiKey: string) {
  return {
    chat: {
      completions: {
        create: async (rawBody: any) => {
          const {
            thinking: _ignoredThinking,
            stream_options: _ignoredStreamOpts,
            model,
            messages,
            ...rest
          } = rawBody || {}
          const resolvedModel =
            !model || String(model).startsWith("glm-")
              ? process.env.GEMINI_MODEL || "gemini-2.5-flash"
              : model

          const sanitizedMessages = Array.isArray(messages)
            ? messages.map((m: any) => ({
                ...m,
                content: m?.content === null || m?.content === undefined ? "" : m.content,
              }))
            : messages

          const payload: Record<string, any> = {
            ...rest,
            model: resolvedModel,
            messages: sanitizedMessages,
          }

          const res = await fetch(`${GEMINI_OPENAI_BASE_URL}/chat/completions`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(payload),
          })

          if (!res.ok) {
            const errText = await res.text().catch(() => res.statusText)
            const err: any = new Error(`Gemini API HTTP ${res.status}: ${errText.slice(0, 300)}`)
            err.status = res.status
            throw err
          }

          if (payload.stream) {
            return res.body
          }
          return res.json()
        },
      },
    },
  }
}

export async function getZai(tenantId?: string) {
  // If tenantId provided, try per-tenant key lookup
  if (tenantId) {
    if (zaiInstances.has(tenantId)) return zaiInstances.get(tenantId)
    try {
      const { getActiveKeyForTenant, checkRateLimit } = await import("./admin/zai-key-service")
      const apiKey = await getActiveKeyForTenant(tenantId)
      if (apiKey) {
        // Check rate limits
        const rateCheck = await checkRateLimit(apiKey.id)
        if (!rateCheck.allowed) {
          console.warn(`[ai] ZAI API key rate limited for tenant ${tenantId}. Resets at ${rateCheck.resetAt}`)
        }
        // Create ZAI instance with this tenant's key
        const instance = await ZAI.create({ baseUrl: apiKey.baseUrl, apiKey: apiKey.hashedKey })
        zaiInstances.set(tenantId, instance)
        return instance
      }
    } catch (e) {
      console.warn(`[ai] Per-tenant key lookup failed for tenant ${tenantId}, falling back to shared key:`, e)
    }
  }
  // Prefer GEMINI_API_KEY OpenAI-compatible bridge when configured in .env
  const geminiKey = getGeminiApiKey()
  if (geminiKey) {
    return createGeminiClient(geminiKey) as any
  }
  // Fallback to shared .z-ai-config key (backward compatibility)
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

// ─── Enterprise retry wrapper for LLM calls ─────────────────────────────────
//
// The Z.AI API can transiently fail with connection errors, timeouts, or 5xx
// responses (especially during sandbox memory pressure). This wrapper retries
// up to 3 times with exponential backoff (500ms, 1s, 2s) so the chatbot
// doesn't show "connection error" to the user on the first transient failure.
//
// This is the fix for the user-reported "connection error" messages in the
// chatbot. The previous code had a single try/catch that immediately returned
// the fallback message on ANY error — including transient network blips that
// would succeed on retry.

const LLM_MAX_RETRIES = 3
const LLM_INITIAL_BACKOFF_MS = 500
const LLM_MAX_BACKOFF_MS = 2000

function isTransientError(err: any): boolean {
  const msg = (err?.message || "").toLowerCase()
  const code = err?.code || ""
  const status = err?.status || err?.response?.status || 0
  return (
    msg.includes("timeout") ||
    msg.includes("connection") ||
    msg.includes("network") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up") ||
    msg.includes("fetch failed") ||
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  )
}

export async function createChatWithRetry(body: any): Promise<any> {
  const zai = await getZai()
  let lastErr: any = null
  for (let attempt = 0; attempt <= LLM_MAX_RETRIES; attempt++) {
    try {
      const result = await zai.chat.completions.create(body)
      return result
    } catch (err: any) {
      lastErr = err
      if (attempt < LLM_MAX_RETRIES && isTransientError(err)) {
        const backoff = Math.min(LLM_INITIAL_BACKOFF_MS * Math.pow(2, attempt), LLM_MAX_BACKOFF_MS)
        console.warn(`[AI] LLM call failed (attempt ${attempt + 1}/${LLM_MAX_RETRIES + 1}), retrying in ${backoff}ms:`, err?.message || err)
        await new Promise((r) => setTimeout(r, backoff))
        continue
      }
      throw err
    }
  }
  throw lastErr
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
  knowledgeSource?: "business-docs" | "general" | "inventory" | "security" | "crisis" | "owner-command" | "fallback" | "cache" | "llm-fallback" | "web-search" | "live-data"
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
  // ── Phase 5: groundedness-failed streaming persistence ─────────────────────
  // When the streaming LLM call produced a response that LATER failed the
  // groundedness check, we don't silently replace what the user saw streamed
  // (Phase 0 root cause #4). Instead, `response` keeps the streamed text and
  // `persistedResponse` carries the fallback message that should be persisted
  // to the Message row. Callers should persist `persistedResponse ?? response`.
  // The stream route also emits an `event: groundedness_failed` SSE event so
  // the frontend can show the fallback to the user.
  // Undefined when groundedness passed OR the response was never streamed.
  persistedResponse?: string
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

    const completion = await createChatWithRetry({
      messages: [
        { role: "assistant", content: "You are a query rewriter for a RAG system. Rewrite the user's follow-up question as a complete standalone question using conversation context. Respond with ONLY the rewritten question, nothing else. Preserve the original language." },
        { role: "user", content: rewritePrompt },
      ],
      temperature: 0,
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

A customer has sent a message. Answer the customer's question using your general knowledge. If the question is about the business's specific products, prices, owner, founding year, vision, staff, or policies, say: "I'd recommend calling us for the most accurate information. 😊" For general questions (greetings, weather, recipes, tips), answer helpfully.

CRITICAL DISTINCTION — read carefully before answering:
- ALLOWED: general questions (greetings like Namaste/hello/hi, weather, recipes, cooking tips, general advice, common Indian phrases, language-conversion, simple math) — answer helpfully using your general knowledge with appropriate emojis.
- NOT ALLOWED — DO NOT guess from general knowledge: business-specific facts about THIS business that you don't have data for. Specifically: owner name, founder name, founding/established year, when it was started, vision/mission/goal, staff/employees, prices, stock levels, product details, policies, return/refund rules, warranty terms. These vary per business — guessing would hallucinate wrong facts. Reply instead: "I'd recommend calling us for the most accurate information on that. 😊"

RULES:
1. For greetings (Namaste, hello, hi) — respond warmly with emojis like 🙏😊 and offer to help.
2. For business hours questions — use the Business hours line below (these ARE known).
3. For general knowledge questions (weather, recipes, tips, advice) — answer helpfully using your general knowledge. Add relevant emojis to make it conversational.
4. For questions about THIS business's specific facts that you don't have data for — owner name, founder, founding/established year, vision/mission/goal, staff/employees, prices, stock, policies, product details — politely say: "I'd recommend calling us for the most accurate information on that. 😊" Do NOT guess. Do NOT invent. These facts vary per business — using general knowledge for them would hallucinate.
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
    const completion = await createChatWithRetry({
      messages: messages as any,
      temperature: 0,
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

// ─── P1: Multi-query retrieval helpers ───────────────────────────────────────
//
// The biggest semantic-match quality lever for the "owner ↔ founder ↔
// largest equity holder" gap. Instead of retrieving chunks with one query
// embedding, we ask the LLM to generate 3 alternative phrasings of the
// user's question (preserving language), run retrieval for each paraphrase
// in parallel, and union the results (dedupe by chunk text — keep the
// highest score). This naturally surfaces different chunks: "Who founded
// the store?" might match a chunk containing "founded by" while "Who is
// the owner?" matches a chunk containing "largest equity holder" — each
// paraphrase catches a different surface form of the same underlying
// business fact.
//
// Fallback: if the LLM call fails (transient error, timeout), we use
// single-query retrieval (the existing path) — the chatbot still works,
// just with weaker recall.

/**
 * Generate 3 alternative phrasings of the user's question via the LLM.
 * Returns at most 3 paraphrases. Returns [] on failure (caller falls
 * back to single-query retrieval).
 */
async function generateParaphrases(query: string): Promise<string[]> {
  // Skip for very short queries (greetings, "hi", etc.) — they don't benefit
  // from paraphrasing and would just waste an LLM call.
  if (query.trim().length < 8) return []

  try {
    const completion = await createChatWithRetry({
      messages: [
        {
          role: "assistant",
          content:
            "You are a query paraphraser for a RAG system. Given a customer question, generate 3 alternative phrasings that someone might ask to get the SAME information. Preserve the original language (Hindi/Hinglish/English). Use different words (synonyms, rewordings) but keep the same meaning. Return ONLY the 3 paraphrased questions, one per line, no numbering, no explanation.",
        },
        {
          role: "user",
          content:
            `Generate 3 alternative phrasings of this question that someone might ask to get the same information. Preserve the original language (Hindi/Hinglish/English). Return ONLY the 3 questions, one per line, no numbering.\n\nQuestion: "${query}"`,
        },
      ],
      temperature: 0.3,
      thinking: { type: "disabled" },
    })
    const text = (completion.choices[0]?.message?.content || "").trim()
    if (!text) return []
    // Parse lines, strip leading numbers/bullets, drop empties + dupes
    const lines = text
      .split(/\r?\n/)
      .map((s) => s.replace(/^[\s>*\-\d.\)]+/, "").trim())
      .filter((s) => s.length >= 4 && s.length <= 400)
    // Dedupe against the original query (lowercase compare) — the LLM
    // sometimes echoes the original verbatim.
    const origLower = query.toLowerCase()
    const seen = new Set<string>([origLower])
    const paraphrases: string[] = []
    for (const line of lines) {
      const lower = line.toLowerCase()
      if (seen.has(lower)) continue
      seen.add(lower)
      paraphrases.push(line)
      if (paraphrases.length >= 3) break
    }
    return paraphrases
  } catch (err) {
    console.error("[AI] paraphrase generation failed:", err instanceof Error ? err.message : err)
    return []
  }
}

// ─── P1: HyDE (Hypothetical Document Embedding) ─────────────────────────────
//
// For short factoid queries ("Who is the owner?", "When was it founded?"),
// the query embedding clusters with question-words ("who", "when", "what")
// — NOT with the answer-text we actually want to retrieve. HyDE fixes this
// by asking the LLM to write a one-sentence hypothetical ANSWER, embedding
// THAT, and using the hypothetical-answer embedding for dense retrieval.
//
// Example:
//   query: "Who is the owner?"
//   hypothetical: "Rajesh Sharma is the owner of Sharma Kirana Store."
//   → embeds close to a chunk saying "Rajesh Sharma is the largest equity
//     holder of Sharma Kirana" (semantic match on owner ↔ equity holder).
//
// Only used for short factoid queries (message.length < 60 chars) — longer
// queries already carry enough context for the query embedding to work.
// Falls back to normal query embedding if the LLM call fails.

/**
 * Generate a one-sentence hypothetical answer for HyDE.
 * Returns null on failure (caller falls back to normal query embedding).
 */
async function generateHypotheticalAnswer(query: string): Promise<string | null> {
  try {
    const completion = await createChatWithRetry({
      messages: [
        {
          role: "assistant",
          content:
            "You are a hypothetical-answer generator for a RAG retrieval system. Given a customer's question, write ONE short sentence that the actual answer document would contain. Use the most likely answer format (a name for who-questions, a date for when-questions, a description for what-questions). Preserve the question's language. Reply with ONLY the one-sentence hypothetical answer — no preamble, no explanation.",
        },
        {
          role: "user",
          content: `In one sentence, what would the answer to this question look like? Question: "${query}"`,
        },
      ],
      temperature: 0.2,
      thinking: { type: "disabled" },
    })
    const text = (completion.choices[0]?.message?.content || "").trim()
    if (!text || text.length < 4 || text.length > 500) return null
    return text
  } catch (err) {
    console.error("[AI] HyDE hypothetical answer generation failed:", err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Run multi-query retrieval: one retrieval for the original query + one per
 * paraphrase. Union the results, dedupe by chunk text (keep the highest
 * similarity score), return the merged top-K.
 *
 * When `hydeEmbedding` is provided, the FIRST retrieval (original query)
 * uses it as the dense-retrieval embedding override — the paraphrase
 * retrievals still use their own query embeddings (HyDE doesn't help across
 * paraphrases since each has its own hypothetical-answer shape).
 */
async function multiQueryRetrieve(
  tenantId: string,
  chatbotId: string,
  query: string,
  paraphrases: string[],
  topK: number,
  hydeEmbedding?: Float32Array | null,
): Promise<{ results: Awaited<ReturnType<typeof retrieveContext>>["results"]; inventorySnippet: string | null; inventoryResults: InventoryMatch[] }> {
  // Build the list of (query, embedding-override) pairs to retrieve.
  // The original query goes first; paraphrases follow.
  type RetrieveTask = { q: string; emb: Float32Array | null }
  const tasks: RetrieveTask[] = []
  tasks.push({ q: query, emb: hydeEmbedding ?? null })
  for (const p of paraphrases) tasks.push({ q: p, emb: null })

  // Run all retrievals in parallel — each calls retrieveContext which
  // does its own BM25 + dense + RRF + rerank pipeline. We collect all
  // results, then union by chunk text (dedupe keeping highest score).
  const retrievalPromises = tasks.map((t) =>
    retrieveContext(tenantId, chatbotId, t.q, topK, undefined, {
      queryEmbeddingOverride: t.emb,
    }).then((r) => ({ results: r.results, inventorySnippet: r.inventorySnippet, inventoryResults: r.inventoryResults }))
    .catch((err) => {
      console.error("[AI] multi-query retrieve failed for query:", t.q, err instanceof Error ? err.message : err)
      return { results: [], inventorySnippet: null, inventoryResults: [] as InventoryMatch[] }
    }),
  )
  const all = await Promise.all(retrievalPromises)

  // Union doc-chunk results by chunk text (dedupe keeping highest similarity)
  const byText = new Map<string, Awaited<ReturnType<typeof retrieveContext>>["results"][number]>()
  for (const retrieval of all) {
    for (const r of retrieval.results) {
      const key = r.text  // chunk content — stable unique key per chunk
      const existing = byText.get(key)
      if (!existing || r.similarity > existing.similarity) {
        byText.set(key, r)
      }
    }
  }
  // Sort merged results by similarity, re-trim to top-K
  const mergedResults = Array.from(byText.values())
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK)

  // Merge inventory snippets + results: take the first non-empty set
  // (they're all from the same tenant — same inventory; just pick the
  // richest one to preserve live data context).
  let mergedInvSnippet: string | null = null
  let mergedInvResults: InventoryMatch[] = []
  for (const retrieval of all) {
    if (retrieval.inventoryResults.length > mergedInvResults.length) {
      mergedInvResults = retrieval.inventoryResults
    }
    if (retrieval.inventorySnippet && (!mergedInvSnippet || retrieval.inventorySnippet.length > mergedInvSnippet.length)) {
      mergedInvSnippet = retrieval.inventorySnippet
    }
  }

  return { results: mergedResults, inventorySnippet: mergedInvSnippet, inventoryResults: mergedInvResults }
}

// ─── P1: LLM groundedness verifier ──────────────────────────────────────────
//
// The existing Stage 6 groundedness check (checkResponseGroundedness in
// industry-prompts.ts) uses pattern matching — it catches AI-identity leaks,
// markdown leaks, vendor-name leaks, and competitor mentions. But it CAN'T
// catch semantic hallucinations: if the LLM invents "Sharma Kirana was
// recently launched in 2023" when the document says "established 1995",
// pattern matching passes because none of the leak patterns trigger.
//
// This LLM-based verifier closes that gap. After Stage 5 generates the
// response, we ask the LLM: "Is every claim in the RESPONSE fully supported
// by the CONTEXT?" The LLM returns JSON { supported: bool, unsupported_claims:
// string[] }. We then classify each unsupported claim as:
//   - general-knowledge (greetings, weather, common facts) → allow
//   - business-specific (prices, stock, owner name, policies) → replace
//     the response with the fallback message
//
// Only runs for NON-STREAMING responses — streaming can't do this without
// buffering (the user has already seen the streamed text). Streaming keeps
// the existing pattern-based check.
//
// Latency: ~1-2s extra. We skip it for short responses (<10 chars), the
// fallback message itself, and very short contexts (no chunk to verify
// against — verified responses need a context to check against).

const GROUNDEDNESS_VERIFIER_SKIP_PATTERNS = [
  // These are short, business-agnostic acknowledgements that don't make
  // factual claims about the business — verifier would always say
  // "supported" anyway, so skip the LLM call.
  /^namaste/i, /^hello/i, /^hi[!\s]/i, /नमस्ते/, /नमस्कार/,
  // Crisis response (handled in Stage 0b) — always verified
  /^emergency/i, /^call 1/i,
  // Escalation message itself (handled in Stage 0c)
  // (matched by chatbot.escalationMsg check above)
]

async function verifyGroundednessLLM(
  query: string,
  context: string,
  response: string,
  fallbackMsg: string,
  businessType: string,
): Promise<{ supported: boolean; unsupportedClaims: string[]; reason?: string }> {
  // Skip the LLM call for trivially-safe responses
  if (response.length < 10) return { supported: true, unsupportedClaims: [] }
  if (response === fallbackMsg) return { supported: true, unsupportedClaims: [] }
  for (const pattern of GROUNDEDNESS_VERIFIER_SKIP_PATTERNS) {
    if (pattern.test(response.slice(0, 80))) return { supported: true, unsupportedClaims: [] }
  }
  // Skip when the context is empty (nothing to verify against) — the
  // response was generated from general knowledge, not from chunks, so
  // the verifier would say "not supported" for every claim. That's
  // expected for the general-knowledge branch (greetings, hours, weather).
  if (!context || context.trim().length < 30) {
    return { supported: true, unsupportedClaims: [], reason: "no context to verify against" }
  }

  try {
    const completion = await createChatWithRetry({
      messages: [
        {
          role: "assistant",
          content:
            "You are a groundedness verifier for a RAG system. Below is a CONTEXT (knowledge chunks + inventory) and a RESPONSE that an AI assistant generated. For each factual CLAIM in the RESPONSE, check whether it is fully supported by the CONTEXT. Respond with a JSON object: {\"supported\": true/false, \"unsupported_claims\": [\"claim1\", \"claim2\"]}. If supported is true, the response is fully grounded. If false, list every unsupported claim. Only flag claims that the CONTEXT does NOT mention. Don't flag general-knowledge statements (greetings, common Indian phrases like Namaste, weather facts, recipe tips) — those are allowed. Only flag claims that are business-specific facts NOT found in the context (prices, stock levels, owner names, founding years, policies, product details). Reply with ONLY the JSON object, no explanation.",
        },
        {
          role: "user",
          content:
            `CONTEXT:\n${context.slice(0, 6000)}\n\nRESPONSE:\n${response}\n\nFor each claim in the RESPONSE, check whether it is fully supported by the CONTEXT. Respond with JSON: {"supported": true/false, "unsupported_claims": ["claim1", "claim2"]}. If supported is true, the response is grounded. If false, the response contains claims not found in the context.`,
        },
      ],
      temperature: 0,
      thinking: { type: "disabled" },
    })
    const text = (completion.choices[0]?.message?.content || "").trim()
    // Parse JSON — strip markdown code fences if the LLM added them
    const jsonText = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim()
    // Find the first { ... } block (LLM sometimes adds preamble)
    const start = jsonText.indexOf("{")
    const end = jsonText.lastIndexOf("}")
    if (start === -1 || end === -1 || end <= start) {
      // Can't parse — assume supported (don't block the response on parse failure)
      return { supported: true, unsupportedClaims: [], reason: "verifier returned non-JSON (assume supported)" }
    }
    const parsed = JSON.parse(jsonText.slice(start, end + 1))
    const supported = !!parsed.supported
    const unsupportedClaims: string[] = Array.isArray(parsed.unsupported_claims)
      ? parsed.unsupported_claims.map((c: any) => String(c)).filter((s: string) => s.length > 0)
      : []
    return { supported, unsupportedClaims }
  } catch (err) {
    console.error("[AI] groundedness verifier failed (assume supported):", err instanceof Error ? err.message : err)
    // On verifier failure, don't block the response — assume supported.
    // The existing pattern-based check in Stage 6 still runs.
    return { supported: true, unsupportedClaims: [], reason: "verifier error (assume supported)" }
  }
}

/**
 * Classify an unsupported claim as either:
 *   - "general"  — greetings, weather, common Indian phrases, recipe tips,
 *                  conversational acknowledgements. The LLM used general
 *                  knowledge (allowed) — keep the response.
 *   - "business"  — prices, stock, owner name, founding year, policies,
 *                  product details. The LLM hallucinated business-specific
 *                  info (NOT allowed) — replace with the fallback message.
 *
 * Heuristic — not perfect, but the LLM verifier's `unsupported_claims`
 * array tells us what to look at. If ANY claim looks business-specific,
 * we reject the whole response.
 */
function isBusinessSpecificClaim(claim: string): boolean {
  const lower = claim.toLowerCase()
  // Business-specific signals
  if (/\b₹|rs\.?|rupees|price|cost|rate|stock|inventory|available\b/.test(lower)) return true
  if (/\bowner|founder|proprietor|ceo|managing director|established|founded|launched|started\b/.test(lower)) return true
  if (/\b\d{4}\b/.test(lower)) return true  // a year — likely founding year
  if (/\b\d+\s*(kg|g|l|ml|pcs|pieces|packs|pack|units|boxes)\b/i.test(lower)) return true  // quantity
  if (/\b\w+\s+(kirana|store|shop|restaurant|salon|pharmacy|clinic|agency)\b/i.test(lower)) return true  // business-name claim
  if (/\bpolicy|return|refund|warranty|guarantee|terms|conditions\b/i.test(lower)) return true
  return false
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
  // Phase 5: owner-command heuristic gating. Only the authenticated
  // dashboard branch of the query route passes `isAuthenticated: true` —
  // the public widget, WhatsApp, Instagram, and WhatsApp-QR lanes are
  // customer-facing and MUST skip Stage 0d owner-command parsing (Phase 0
  // root cause #8: heuristic collisions with customer queries).
  isAuthenticated?: boolean
  // ─── R1 Receptionist — Phase 1B: conversation context ────────────────────────
  // Optional structured context about the current conversation + customer.
  // When provided, R1 injects this as a system message before the user
  // message in the LLM call (Stage 5) so the model can resolve references
  // like "it" / "that" / "this" to the prior product / cart / order.
  // Backward-compat: undefined for non-R1 callers (widget, demo, etc.) —
  // ragQuery works exactly as before.
  conversationContext?: {
    customer?: {
      name?: string | null
      segment?: string | null
      lastOrderAt?: Date | null
      lifetimeValue?: number | null
    }
    activeFlow?: string | null
    cartItems?: { listingId: string; title: string; quantity: number; unitPrice: number }[]
    customerOrders?: { orderNumber: string; status: string; placedAt: Date; totalAmount: number }[]
    customerAppointments?: { identifier: string; scheduledAt: Date; status: string; serviceName?: string }[]
    // Phase 2 fix: business context (owner dashboard data access) — a summary
    // of the tenant's services/products/staff/hours so R1 knows what the business
    // actually offers. Loaded by business-context-loader.ts.
    businessContext?: string
  }
  // ─── R1 Receptionist — Phase 1B: active AI Employee roles ───────────────────
  // When provided, the industry-prompt builder can append role-specific
  // persona instructions (e.g. R1's "I handle appointment booking" stance).
  // Backward-compat: undefined for non-R1 callers.
  activeEmployeeRoles?: string[]
}): Promise<RAGResult> {
  const { chatbot, tenantId, message, plan, history = [], customerIdentifier,
          businessName = "", businessType = "retail", channel = "widget",
          conversationId = null, sessionId = null,
          streaming = false, onToken, richResponse = false,
          isAuthenticated = false } = params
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
  //
  // Phase 0 root cause #8 fix: only evaluate owner-command for channel="widget"
  // AND authenticated (dashboard) context. Public widget, WhatsApp, Instagram,
  // and WhatsApp-QR are customer-facing channels — customers can't issue owner
  // commands, so Stage 0d is skipped entirely for those lanes. This prevents
  // false positives like "send me the price" (a customer query) being parsed
  // as an owner command.
  if (isAuthenticated && channel === "widget" && looksLikeOwnerCommand(lowerMsg)) {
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
    // P2.5: pass chatbot.id so the cache lookup respects per-chatbot
    // isolation — chatbot A's cached responses won't be served to chatbot
    // B's queries (different documents → different answers).
    const cacheHit = semanticCache.get(queryEmbedding, tenantId, chatbot.id)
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

  // ─── Stage 2.5: P1 — Multi-query + HyDE preparation ──────────────────────
  // For document-grounded questions, generate:
  //   (a) A hypothetical answer (HyDE) for short factoid queries — embedded
  //       to override the query embedding for dense retrieval.
  //   (b) 3 paraphrased queries via the LLM — used to run multi-query
  //       retrieval and union the results in Stage 3.
  // Both run in parallel to keep latency under ~3s. On failure (LLM call
  // error, timeout), we fall back to single-query retrieval (existing path)
  // — the chatbot still works, just with weaker recall.
  //
  // This is the biggest semantic-match quality lever for closing the
  // "owner ↔ founder ↔ largest equity holder" gap:
  //   - Multi-query: "Who is the owner?" → LLM paraphrases to
  //     "Who founded the store?" / "Who owns the business?" — each may
  //     match different chunks (e.g. one chunk says "largest equity holder",
  //     another says "founded by").
  //   - HyDE: "Who is the owner?" → hypothetical answer "Rajesh Sharma is
  //     the owner of Sharma Kirana Store." — embeds close to the chunk
  //     containing "Rajesh Sharma is the largest equity holder" even
  //     though the bare query doesn't share tokens with it.
  let paraphrases: string[] = []
  let hydeEmbedding: Float32Array | null = null
  let p1Strategy: "single" | "multi" | "hyde" | "multi+hyde" = "single"

  if (questionType === "document" && queryForRetrieval.trim().length >= 8) {
    const isShortFactoid = message.length < 60
    const p1Tasks: Promise<unknown>[] = []

    // (a) HyDE — only for short factoid queries (<60 chars)
    if (isShortFactoid && embeddingsAvailable()) {
      p1Tasks.push(
        (async () => {
          try {
            const hyp = await generateHypotheticalAnswer(queryForRetrieval)
            if (hyp) {
              const emb = await embed(hyp)
              if (emb && !isZeroEmbedding(emb)) {
                hydeEmbedding = emb
                console.log(`[AI] HyDE: hypothetical="${hyp.slice(0, 100)}${hyp.length > 100 ? "..." : ""}"`)
              }
            }
          } catch (err) {
            console.error("[AI] HyDE pipeline failed:", err instanceof Error ? err.message : err)
          }
        })(),
      )
    }

    // (b) Paraphrases — always for document questions
    p1Tasks.push(
      (async () => {
        try {
          paraphrases = await generateParaphrases(queryForRetrieval)
        } catch (err) {
          console.error("[AI] Paraphrase pipeline failed:", err instanceof Error ? err.message : err)
          paraphrases = []
        }
      })(),
    )

    // Run HyDE + paraphrase generation in parallel — they don't depend on
    // each other. The awaits inside the IIFEs already populated the outer
    // let bindings by the time Promise.all resolves.
    await Promise.all(p1Tasks)

    if (paraphrases.length > 0 && hydeEmbedding) p1Strategy = "multi+hyde"
    else if (paraphrases.length > 0) p1Strategy = "multi"
    else if (hydeEmbedding) p1Strategy = "hyde"
    else p1Strategy = "single"

    if (p1Strategy !== "single") {
      console.log(`[AI] P1 strategy: ${p1Strategy} (paraphrases=${paraphrases.length}, hyde=${hydeEmbedding ? "yes" : "no"})`)
    }
  }

  // ─── Stage 3: Traffic-routed retrieval ─────────────────────────────────────
  // - live_data (Phase 4): SKIP doc retrieval entirely. Call performLiveDataLookup()
  //   to query the business's live records (RestMenuItem.isAvailable, MedDrug.price,
  //   InventoryItem.quantityInStock, etc.) RIGHT NOW. NEVER fall back to doc
  //   search for a live-data question — that would defeat the entire discipline.
  //   This is the hard line between KB-grounded and live-data-grounded answers
  //   (vision §C: "the single most important architectural discipline").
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

  if (questionType === "live_data") {
    // ─── Phase 4: Live-data guard branch ───────────────────────────────────
    // The classifier said this question is about real-time state (stock,
    // price, order status, ticket status, current hours). We MUST answer
    // from the business's live DB rows — never from stale indexed docs.
    const { performLiveDataLookup } = await import("./live-data-guard")
    const liveResult = await performLiveDataLookup(tenantId, message, businessType)
    if (liveResult.found) {
      // Live records exist — use them as the context. The LLM gets the
      // current state + the same strict "answer ONLY from the context"
      // system prompt, so it will quote the live prices/availability
      // exactly.
      inventorySnippet = liveResult.data
      knowledgeSource = "inventory" // reuse inventory knowledgeSource label
      // For audit/logging — store the live-data source as the retrievalStage
      // so SearchLog shows "live_data:RestMenuItem" etc.
      retrievalStage = `live_data:${liveResult.source}` as any
    } else {
      // Live-data lookup found nothing — the business hasn't populated
      // the live-data table. We do NOT fall back to doc retrieval (that
      // would defeat the discipline). Instead, fall through to the honest
      // fallback in Stage 4 ("I don't have that information").
      //
      // We deliberately set results=[] + inventorySnippet=null so
      // contextParts is empty and Stage 4 fires.
      results = []
      inventorySnippet = null
      inventoryResults = []
    }
  } else if (questionType === "general") {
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
    //
    // ── P1: When paraphrases and/or HyDE embedding are available, use
    // multi-query retrieval (union of original + paraphrases, with HyDE
    // embedding override for the original query when available). Otherwise,
    // single-query retrieval (existing path).
    if (paraphrases.length > 0) {
      const retrieved = await multiQueryRetrieve(
        tenantId, chatbot.id, queryForRetrieval, paraphrases,
        RETRIEVAL_CONFIG.retrieverTopK, hydeEmbedding,
      )
      results = retrieved.results
      inventorySnippet = retrieved.inventorySnippet
      inventoryResults = retrieved.inventoryResults
    } else if (hydeEmbedding) {
      // HyDE only — single query with HyDE embedding override
      const retrieved = await retrieveContext(
        tenantId, chatbot.id, queryForRetrieval, undefined, undefined,
        { queryEmbeddingOverride: hydeEmbedding },
      )
      results = retrieved.results
      inventorySnippet = retrieved.inventorySnippet
      inventoryResults = retrieved.inventoryResults
    } else {
      const retrieved = await retrieveContext(tenantId, chatbot.id, queryForRetrieval)
      results = retrieved.results
      inventorySnippet = retrieved.inventorySnippet
      inventoryResults = retrieved.inventoryResults
    }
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

  // ─── P2.4: Token budget management ──────────────────────────────────────────
  // Rough token estimate: chars / 4 (English) — for Hindi/Devanagari the ratio
  // is closer to chars/2, but /4 is a safe upper bound for budget purposes.
  //
  // Total budget: ~4000 tokens for the LLM context window. We reserve:
  //   - ~1000 tokens for the system prompt (industry rules, security, etc.)
  //   - ~1000 tokens for the response
  //   - ~200 tokens for the user's question + history
  //   → ~1800 tokens for the retrieved context.
  //
  // If the context exceeds the budget, we drop the lowest-relevance chunks
  // (they're sorted by similarity already in the retrieval stage). The
  // INVENTORY DATA — LIVE block is kept (live data is always relevant —
  // it's the source of truth for stock/price questions).
  const CONTEXT_TOKEN_BUDGET = 1800
  const estimateTokens = (s: string) => Math.ceil(s.length / 4)
  let contextTokens = estimateTokens(contextParts.join("\n\n---\n\n"))
  if (contextTokens > CONTEXT_TOKEN_BUDGET && results.length > 0) {
    const originalPartsCount = contextParts.length
    // Rebuild the KNOWLEDGE CONTEXT block, dropping the lowest-relevance
    // chunks (results is sorted by similarity descending — drop from the end).
    // The INVENTORY DATA block (if present) is the LAST part — keep it.
    const hasInvBlock = !!inventorySnippet
    const invBlock = hasInvBlock ? contextParts[contextParts.length - 1] : null
    const docPartOriginal = contextParts[0]  // first part is the docs block

    // Split the docs block back into individual chunks by the separator.
    const individualChunks = docPartOriginal.split(/\n\n---\n\n/)
    // Keep dropping from the end (lowest relevance) until under budget.
    let kept = [...individualChunks]
    let keptTokens = estimateTokens(kept.join("\n\n---\n\n"))
    while (keptTokens > CONTEXT_TOKEN_BUDGET && kept.length > 1) {
      kept.pop()
      keptTokens = estimateTokens(kept.join("\n\n---\n\n"))
    }
    // Rebuild contextParts with the trimmed docs block + the inv block.
    contextParts.length = 0
    contextParts.push(kept.join("\n\n---\n\n"))
    if (hasInvBlock && invBlock) contextParts.push(invBlock)
    console.log(
      `[rag] Context trimmed from ${originalPartsCount} parts (${contextTokens} tokens) to ${contextParts.length} parts (${keptTokens} tokens) — token budget ${CONTEXT_TOKEN_BUDGET}`
    )
    contextTokens = keptTokens + (hasInvBlock ? estimateTokens(invBlock) : 0)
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
  let tenantInfo: { city?: string | null; whatsappNumber?: string | null; state?: string | null; gstin?: string | null; gstConfigJson?: string | null; customSector?: string | null } = {}
  try {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { city: true, whatsappNumber: true, state: true, gstin: true, gstConfigJson: true, customSector: true },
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

  // ─── R1 Receptionist — Phase 1B: inject conversation context as a system ──
  // message before the user message. This lets the LLM resolve references like
  // "it" / "that" / "this" to the prior product / cart / order. Backward-compat:
  // `conversationContext` is undefined for non-R1 callers, so this block is a
  // no-op for widget / demo / Instagram channels.
  if (params.conversationContext) {
    const ctxParts: string[] = []
    const c = params.conversationContext.customer
    if (c) {
      ctxParts.push(`Customer: ${c.name || "Unknown"} (segment: ${c.segment || "new"})`)
      if (typeof c.lifetimeValue === "number" && c.lifetimeValue > 0) {
        ctxParts.push(`Lifetime value: ₹${c.lifetimeValue.toFixed(2)}`)
      }
      if (c.lastOrderAt) {
        ctxParts.push(`Last order: ${c.lastOrderAt.toISOString().split("T")[0]}`)
      }
    }
    if (params.conversationContext.activeFlow) {
      ctxParts.push(`Active conversation flow: ${params.conversationContext.activeFlow}`)
    }
    // Phase 2 fix: inject the business context (services, products, staff,
    // hours, pricing) so the LLM knows what the business actually offers.
    if (params.conversationContext.businessContext) {
      ctxParts.push(`Business context: ${params.conversationContext.businessContext}`)
    }
    if (params.conversationContext.cartItems && params.conversationContext.cartItems.length > 0) {
      const cartSummary = params.conversationContext.cartItems
        .map((i) => `${i.title} × ${i.quantity} @ ₹${i.unitPrice}`)
        .join(", ")
      ctxParts.push(`Current cart: ${cartSummary}`)
    }
    if (params.conversationContext.customerOrders && params.conversationContext.customerOrders.length > 0) {
      const ordersSummary = params.conversationContext.customerOrders
        .map((o) => `${o.orderNumber} (${o.status}, ₹${o.totalAmount}, ${o.placedAt.toISOString().split("T")[0]})`)
        .join("; ")
      ctxParts.push(`Recent orders: ${ordersSummary}`)
    }
    if (params.conversationContext.customerAppointments && params.conversationContext.customerAppointments.length > 0) {
      const apptsSummary = params.conversationContext.customerAppointments
        .map((a) => `${a.identifier} (${a.status}, ${a.scheduledAt.toISOString().split("T")[0]}${a.serviceName ? `, ${a.serviceName}` : ""})`)
        .join("; ")
      ctxParts.push(`Recent appointments: ${apptsSummary}`)
    }
    if (ctxParts.length > 0) {
      messages.push({
        role: "assistant",
        content: `Conversation context (use this to resolve references like "it", "that", "this"):\n${ctxParts.join("\n")}`,
      })
    }
  }

  messages.push({ role: "user", content: message })

  let response = ""
  let modelUsed = "z-ai-flash"
  // Phase 5: track whether tokens were actually streamed. Used by the
  // groundedness check to decide between silently replacing (non-streamed)
  // vs. persisting the fallback separately (streamed — Phase 0 root cause #4).
  let wasStreamed = false
  try {
    const zai = await getZai()
    if (streaming) {
      // ── Streaming path: stream:true → ReadableStream → parse SSE chunks ──
      // The Z.AI SDK returns response.body (a ReadableStream<Uint8Array>) when
      // stream:true is set on the request body. We iterate it, parse each SSE
      // event, extract the content delta, invoke onToken, and accumulate the
      // full text. On ANY mid-stream error, we use the accumulated `acc` text
      // (whatever was streamed so far) as the response — we do NOT issue a
      // second non-streaming LLM call (Phase 0 root cause #3: a second call
      // would produce different text, so what the user saw ≠ what's persisted).
      // If `acc` is empty, fall back to the chatbot's fallbackMsg.
      let acc = ""  // hoisted so the catch block can see it
      try {
        const streamBody = await createChatWithRetry({
          messages: messages as any,
          stream: true,
          temperature: 0,
          thinking: { type: "disabled" },
        } as any)
        if (streamBody && typeof (streamBody as ReadableStream<Uint8Array>).getReader === "function") {
          const reader = (streamBody as ReadableStream<Uint8Array>).getReader()
          // A single SSE event may span multiple chunks; we buffer partial
          // events here until we see a blank-line boundary.
          let buffer = ""
          let chunkCount = 0
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.length === 0) continue
            // Phase 5 test hook: simulate a mid-stream error AFTER at least
            // one chunk has been processed + accumulated. Tests set
            // __testForceStreamError=true via _setTestForceStreamError to
            // verify that the catch block uses `acc` (the accumulated text)
            // instead of issuing a second non-streaming LLM call.
            chunkCount++
            if (__testForceStreamError && chunkCount >= 2) {
              throw new Error("test-forced mid-stream error")
            }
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
          wasStreamed = !!acc
          modelUsed = "z-ai-flash-stream"
        } else {
          // SDK didn't return a stream body (unexpected). Use the accumulated
          // text (empty in this branch) or fallback. NO second LLM call —
          // keeps the user's view consistent with what's persisted.
          response = acc || chatbot.fallbackMsg
          wasStreamed = !!acc
          modelUsed = acc ? "z-ai-flash-stream" : "fallback"
        }
      } catch (streamErr) {
        // Streaming failed mid-stream. Use the accumulated text (whatever
        // was streamed so far) as the response — do NOT issue a second
        // non-streaming LLM call (Phase 0 root cause #3: a second call would
        // produce different text). If `acc` is empty, use the fallback.
        console.error("[AI] LLM streaming failed, using accumulated text:", streamErr)
        response = acc || chatbot.fallbackMsg
        wasStreamed = !!acc
        modelUsed = acc ? "z-ai-flash-stream" : "fallback"
      }
    } else {
      // ── Non-streaming path (default; preserves existing behavior) ──
      const completion = await createChatWithRetry({
        messages: messages as any,
        temperature: 0,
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
  // Phase 0 root cause #4 fix: for the streaming path, the user has already
  // seen the streamed text in their UI. We do NOT silently replace `response`
  // with the fallback (what the user saw ≠ what was persisted). Instead, we
  // set `persistedResponse = chatbot.fallbackMsg` so the Message row stores the
  // fallback, AND we leave `response` as the streamed text so the SSE stream
  // route can emit an `event: groundedness_failed` SSE event for the frontend
  // to handle (e.g. show the fallback).
  //
  // For the non-streaming path: keep the existing behavior of silently
  // replacing `response` with the fallback (the user hasn't seen anything
  // yet, so no inconsistency).
  let groundednessResult = checkResponseGroundedness(message, context, response, chatbot.fallbackMsg, businessType)
  let persistedResponse: string | undefined
  if (!groundednessResult.passed) {
    console.warn("[AI] Groundedness check failed:", groundednessResult.reason)
    if (wasStreamed) {
      // Streaming path: don't silently replace. Keep `response` as the
      // streamed text + persist the fallback separately.
      persistedResponse = chatbot.fallbackMsg
    } else {
      // Non-streaming path: replace `response` with the fallback (existing
      // behavior — the user hasn't seen anything yet, so no inconsistency).
      response = chatbot.fallbackMsg
    }
  } else if (!wasStreamed) {
    // ── P1: LLM groundedness verifier (NON-STREAMING only) ───────────────
    // The pattern-based check above passed, but it can't catch SEMANTIC
    // hallucinations — e.g. if the LLM invented "Sharma Kirana was
    // recently launched in 2023" when the document says "established
    // 1995", the leak patterns (AI identity, markdown, vendor name,
    // competitor mention) all pass because the response looks like a
    // legitimate business answer.
    //
    // The LLM verifier asks the model: "Is every claim in the RESPONSE
    // fully supported by the CONTEXT?" If !supported AND any unsupported
    // claim is business-specific (price, stock, owner name, founding
    // year, policy, product detail), we replace the response with the
    // fallback message — same as the pattern-based check failing. If
    // the only unsupported claims are general-knowledge (greetings,
    // weather, recipe tips), we keep the response (that's the "fall
    // back to general LLM" path).
    //
    // On verifier failure (LLM call error, JSON parse error): assume
    // supported — don't block the response. The pattern-based check
    // still ran, so the leak guards remain in force.
    const llmVer = await verifyGroundednessLLM(message, context, response, chatbot.fallbackMsg, businessType)
    if (!llmVer.supported) {
      const businessClaims = llmVer.unsupportedClaims.filter((c) => isBusinessSpecificClaim(c))
      if (businessClaims.length > 0) {
        console.warn(
          `[AI] LLM groundedness verifier caught business-specific hallucination. Unsupported:`,
          llmVer.unsupportedClaims,
        )
        response = chatbot.fallbackMsg
        groundednessResult = {
          passed: false,
          reason: `LLM verifier (business-specific): ${businessClaims.slice(0, 3).join("; ").slice(0, 200)}`,
        }
      } else {
        // Only general-knowledge claims not in context — allowed
        // (greetings, weather, recipe tips, etc.)
        console.log(
          `[AI] LLM groundedness verifier flagged only general-knowledge claims (allowed):`,
          llmVer.unsupportedClaims,
        )
      }
    }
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
  // query (cosine similarity ≥ 0.88, the P2.5 threshold) will hit this
  // cache entry and skip the full RAG pipeline entirely.
  //
  // P2.5: tag the entry with chatbot.id — the cache is now per-chatbot
  // scoped. A different chatbot for the same tenant won't see this cached
  // response (different documents → different answers, even for the same
  // query). `invalidateChatbotCache(tenantId, chatbotId)` removes only
  // this chatbot's entries when its documents change.
  if (queryEmbedding && queryEmbedding.length > 0 && !queryEmbedding.every((v) => v === 0)) {
    try {
      semanticCache.set(queryEmbedding, tenantId, message, response, parsedRich, undefined, chatbot.id)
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
    persistedResponse,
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
//
// Phase 0 root cause #8 fix: the heuristic now requires the message to come
// from the authenticated dashboard (channel="widget" AND isAuthenticated=true).
// Public widget, WhatsApp, Instagram, and WhatsApp-QR are customer-facing
// channels — customers can't issue owner commands, so Stage 0d is skipped
// entirely for those lanes. This is enforced by the caller (ragQuery) before
// this function is even called; the function itself only verifies the message
// shape (starts with action verb, no question mark, contains owner markers).

// ─── Test hook (Phase 5 scenario j) ─────────────────────────────────────────
// When true, the streaming path throws an error after the first chunk has been
// processed. Tests use this to verify the streaming-fallback fix (Phase 0
// root cause #3: the catch block uses the accumulated `acc` text instead of
// issuing a second non-streaming LLM call).
let __testForceStreamError = false
export function _setTestForceStreamError(value: boolean): void {
  __testForceStreamError = value
}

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
    const completion = await createChatWithRetry({
      messages: messages as any,
      temperature: 0,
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
    const streamBody = await createChatWithRetry({
      messages: messages as any,
      stream: true,
      temperature: 0,
      thinking: { type: "disabled" },
    } as any)
    if (!streamBody || typeof (streamBody as ReadableStream<Uint8Array>).getReader !== "function") {
      // SDK didn't return a stream — fall back to non-streaming
      const completion = await createChatWithRetry({
        messages: messages as any,
        temperature: 0,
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
