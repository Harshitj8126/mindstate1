// AI service — LLM chat completions via z-ai-web-dev-sdk (backend only).
// Generates grounded RAG responses using retrieved context + tenant config.

import ZAI from "z-ai-web-dev-sdk"
import type { Chatbot } from "@prisma/client"
import { ESCALATION_KEYWORDS, type PlanConfig } from "./plans"
import { retrieveContext, getCachedResponse, setCachedResponse, buildCacheKey } from "./retrieval"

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
}

// ─── System prompt assembly (per-tenant) ─────────────────────────────────────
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
2. The CONTEXT contains product lists, prices, stock levels, catalogues, FAQs and inventory data. SEARCH IT CAREFULLY before saying you don't know. Match product names flexibly (e.g. "Azithromycin 500" matches "Azithromycin 500mg"; "Crocin" matches "Crocin 500mg").
3. Only respond with the fallback message "${chatbot.fallbackMsg}" if the CONTEXT truly contains NOTHING related to the customer's question. If any product, price, or stock info is present in the context, use it.
4. Match the customer's language. If they write in Hindi or Hinglish, reply in Hindi/Hinglish (in Devanagari or Roman script as they used). If English, reply in English.
5. Keep the response concise and helpful: 1-3 short sentences for WhatsApp, up to 4 for website.
6. Never mention that you are an AI, a chatbot, or powered by any company. You are simply "${chatbot.name}".
7. Never invent prices, stock levels, or product details. Use only what the CONTEXT says. If a price is listed, quote it exactly.
8. If the context mentions an item is "Out of stock", "not available", or quantity is 0, explicitly tell the customer it is currently not available.
9. Be polite and Indian-culturally appropriate. Use "Namaste", "Ji", "Sir/Madam" where natural in Hindi contexts.
10. Do not use markdown formatting (**, ##, etc). Plain text only. Use ₹ for rupees.

${toneInstruction}

Business hours: ${chatbot.businessHoursStart} to ${chatbot.businessHoursEnd}.

CONTEXT (this is the ONLY information you can use to answer):
${context}

If the customer asks to speak with a human, agent, or says "help me", respond with exactly: "${chatbot.escalationMsg}"`
}

// ─── Main RAG query function ──────────────────────────────────────────────────
export async function ragQuery(params: {
  chatbot: Chatbot
  tenantId: string
  message: string
  plan: PlanConfig
  history?: { role: string; content: string }[]
}): Promise<RAGResult> {
  const { chatbot, tenantId, message, plan, history = [] } = params
  const start = Date.now()

  // 1. Escalation keyword check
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
    }
  }

  // 2. Cache check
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
    }
  }

  // 3. Retrieve context (TF-IDF over tenant's chunks + live inventory)
  const { results, inventorySnippet } = await retrieveContext(tenantId, chatbot.id, message)
  const contextParts: string[] = []
  if (results.length > 0) {
    contextParts.push(results.map((r, i) => `[Source ${i + 1}: ${r.documentName}]\n${r.text}`).join("\n\n"))
  }
  if (inventorySnippet) {
    contextParts.push(inventorySnippet)
  }

  // 4. If no context at all → fallback (don't call LLM with no grounding)
  if (contextParts.length === 0) {
    return {
      response: chatbot.fallbackMsg,
      cached: false,
      modelUsed: "none",
      responseMs: Date.now() - start,
      confidence: 0,
      sources: [],
      escalated: false,
      fallback: true,
    }
  }

  const context = contextParts.join("\n\n---\n\n")
  const systemPrompt = buildSystemPrompt(chatbot, context, plan)

  // 5. Build messages — system prompt + recent history + current message
  const messages: { role: string; content: string }[] = [{ role: "assistant", content: systemPrompt }]
  // include last 6 messages of history for multi-turn context
  const recentHistory = history.slice(-6)
  for (const m of recentHistory) {
    messages.push({ role: m.role === "user" ? "user" : "assistant", content: m.content })
  }
  messages.push({ role: "user", content: message })

  // 6. LLM call (Gemini Flash equivalent via z-ai-web-dev-sdk)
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

  const confidence = results.length > 0 ? Math.min(1, results[0].similarity * 1.8) : 0.5

  // 7. Cache the response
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
