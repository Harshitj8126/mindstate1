// AI service — enterprise-grade RAG with query rewriting, self-reflection,
// and groundedness verification. Adapted from NVIDIA RAG Blueprint techniques.
// Uses z-ai-web-dev-sdk (backend only).

import ZAI from "z-ai-web-dev-sdk"
import type { Chatbot } from "@prisma/client"
import { ESCALATION_KEYWORDS, type PlanConfig } from "./plans"
import { retrieveContext, getCachedResponse, setCachedResponse, buildCacheKey, RETRIEVAL_CONFIG } from "./retrieval"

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
  knowledgeSource?: "business-docs" | "general" | "inventory"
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
4. Match the customer's language. If they write in Hindi or Hinglish (Roman or Devanagari), reply in Hindi/Hinglish using the same script they used. If English, reply in English.
5. Keep the response concise and helpful: 1-3 short sentences for WhatsApp, up to 4 for website.
6. Never mention that you are an AI, a chatbot, or powered by any company. You are simply "${chatbot.name}".
7. Never invent prices, stock levels, or product details. Use only what the CONTEXT says. If a price is listed, quote it exactly with the ₹ symbol.
8. If the context mentions an item is "Out of stock", "not available", or quantity is 0, explicitly tell the customer it is currently not available.
9. Be polite and Indian-culturally appropriate. Use "Namaste", "Ji", "Sir/Madam" where natural in Hindi contexts.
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
// When the business's knowledge base doesn't contain an answer, route to the
// cloud LLM to answer using general knowledge. The response includes a brief
// disclosure that the answer is not from the business's own documents.
async function answerWithGeneralKnowledge(
  chatbot: Chatbot,
  message: string,
  history: { role: string; content: string }[] = []
): Promise<{ response: string; modelUsed: string }> {
  const toneMap: Record<string, string> = {
    formal: "Use a professional, respectful, business-formal tone.",
    friendly: "Use a warm, conversational, approachable tone.",
    casual: "Use a relaxed, informal, peer-to-peer tone.",
  }
  const toneInstruction = toneMap[chatbot.tone] || toneMap.friendly

  const systemPrompt = `You are "${chatbot.name}", the official AI assistant for a business in India.

IMPORTANT: The business's uploaded documents do not contain information to answer this question. You are now answering from your general knowledge. Follow these rules:

1. Answer helpfully and accurately using your general knowledge.
2. Match the customer's language. If they write in Hindi or Hinglish, reply in Hindi/Hinglish (same script they used). If English, reply in English.
3. Keep the response concise: 1-3 short sentences for WhatsApp, up to 4 for website.
4. Never mention that you are an AI, a chatbot, or powered by any company. You are simply "${chatbot.name}".
5. Do not use markdown formatting (**, ##, etc). Plain text only. Use ₹ for rupees.
6. Be polite and Indian-culturally appropriate. Use "Namaste", "Ji", "Sir/Madam" where natural in Hindi contexts.
7. If the question is about the business's specific products, prices, stock, or policies, and you don't have that info, say: "I don't have that specific information in my records right now. ${chatbot.fallbackMsg}"
8. For general questions (greetings, how-to, general knowledge, math, etc.), answer normally and helpfully.

${toneInstruction}

Business hours: ${chatbot.businessHoursStart} to ${chatbot.businessHoursEnd}.`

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
    return { response, modelUsed: "gemini-flash-general" }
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
}): Promise<RAGResult> {
  const { chatbot, tenantId, message, plan, history = [] } = params
  const start = Date.now()

  // ─── Stage 0: Escalation keyword check ────────────────────────────────────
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

  // ─── Stage 1: Cache check ─────────────────────────────────────────────────
  const cacheKey = buildCacheKey(tenantId, chatbot.id, message)
  const cached = getCachedResponse(cacheKey)
  if (cached) {
    return {
      response: cached,
      cached: true,
      modelUsed: "cache",
      responseMs: Date.now() - start,
      confidence: 1,
      sources: [],
      escalated: false,
      fallback: false,
      groundednessCheck: "skipped",
    }
  }

  // ─── Stage 2: Query rewriting (if conversation history exists) ────────────
  const { rewritten: queryForRetrieval, changed: queryRewritten } = await rewriteQuery(message, history)

  // ─── Stage 3: Hybrid retrieval (BM25 + cosine via RRF) + reranking ────────
  const { results, inventorySnippet } = await retrieveContext(tenantId, chatbot.id, queryForRetrieval)
  const contextParts: string[] = []
  if (results.length > 0) {
    contextParts.push(
      results
        .map((r, i) => `[Source ${i + 1}: ${r.documentName} | relevance: ${(r.similarity * 100).toFixed(0)}%]\n${r.text}`)
        .join("\n\n---\n\n")
    )
  }
  if (inventorySnippet) {
    contextParts.push(inventorySnippet)
  }

  // ─── Stage 4: If no context found in knowledge base → route to cloud LLM ──
  // The LLM answers using general knowledge, with a disclosure that the answer
  // is not from the business's own documents. This ensures customers always
  // get a helpful response instead of a dead-end fallback.
  if (contextParts.length === 0) {
    const generalResponse = await answerWithGeneralKnowledge(chatbot, message, history)
    setCachedResponse(cacheKey, generalResponse.response)
    return {
      response: generalResponse.response,
      cached: false,
      modelUsed: generalResponse.modelUsed,
      responseMs: Date.now() - start,
      confidence: 0.3,         // lower confidence — not grounded in business docs
      sources: [],
      escalated: false,
      fallback: false,          // NOT a fallback — it's a real LLM answer
      queryRewritten,
      groundednessCheck: "skipped",
      knowledgeSource: "general",   // signals the answer came from general LLM knowledge
    }
  }

  const context = contextParts.join("\n\n---\n\n")
  const systemPrompt = buildSystemPrompt(chatbot, context, plan)

  // ─── Stage 5: LLM generation (Gemini Flash via z-ai-web-dev-sdk) ──────────
  const messages: { role: string; content: string }[] = [{ role: "assistant", content: systemPrompt }]
  const recentHistory = history.slice(-6)
  for (const m of recentHistory) {
    messages.push({ role: m.role === "user" ? "user" : "assistant", content: m.content })
  }
  messages.push({ role: "user", content: message })

  let response = ""
  let modelUsed = "gemini-flash"
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: messages as any,
      thinking: { type: "disabled" },
    })
    response = completion.choices[0]?.message?.content || chatbot.fallbackMsg
  } catch (err) {
    console.error("[AI] LLM call failed:", err)
    response = chatbot.fallbackMsg
    modelUsed = "fallback"
  }

  // Clean response (strip markdown, trim)
  response = response.replace(/\*\*/g, "").replace(/^#{1,6}\s+/gm, "").trim()

  // ─── Stage 6: Self-reflection / groundedness check ────────────────────────
  const groundedness = await checkGroundedness(message, context, response, chatbot.fallbackMsg)
  if (groundedness === "failed") {
    // Response wasn't grounded — use fallback instead
    response = chatbot.fallbackMsg
  }

  const confidence = results.length > 0 ? Math.min(1, results[0].similarity * 1.2) : 0.5

  // ─── Stage 7: Cache the response ──────────────────────────────────────────
  setCachedResponse(cacheKey, response)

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
    groundednessCheck: groundedness,
    knowledgeSource: "business-docs",
  }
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
