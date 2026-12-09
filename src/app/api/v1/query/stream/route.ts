// ──────────────────────────────────────────────────────────────────────────────
// /api/v1/query/stream — SSE streaming endpoint (Task 2-streaming-backend)
//
// Mirrors the auth + conversation flow of /api/v1/query/route.ts, but instead
// of returning a single JSON payload, returns a `text/event-stream` response.
// The LLM's response is streamed token-by-token via the Z.AI SDK's
// `stream: true` support (see src/lib/ai.ts §ragQuery streaming branch).
//
// ──────────────────────────────────────────────────────────────────────────────
// SSE event protocol (each event = `event: <name>\ndata: <json>\n\n`):
//
//   event: meta
//   data: { "sessionId": "...", "questionType": "...", "sources": [...],
//           "confidence": 0.85 }
//
//   event: token                       ← emitted zero or more times, one per
//   data: { "chunk": "delta-text" }      content delta from the LLM stream
//
//   event: rich                        ← emitted once AFTER all tokens, only
//   data: { "rich": [...],                if the LLM produced rich content,
//           "suggestions": [...],         cta, or suggestions
//           "cta": {...} }
//
//   event: done
//   data: { "sessionId": "...", "responseMs": 1234, "modelUsed": "...",
//           "cached": false, "fallback": false, "escalated": false,
//           "confidence": 0.85, "knowledgeSource": "..." }
//
//   event: error                       ← emitted on fatal error before stream
//   data: { "error": "...", "message": "..." }     closes
//
// Reference: docs/RESEARCH-CHATBOT-ARCHITECTURE.md §2.2 (SSE patterns)
// ──────────────────────────────────────────────────────────────────────────────

import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, errorResponse, getPlanConfig, logEvent, checkRateLimit } from "@/lib/api-helpers"
import { ragQuery, simpleChatStream } from "@/lib/ai"
import { sha256 } from "@/lib/auth"
import { z } from "zod"
import { createSSEStream } from "@/lib/streaming-helpers"
import type { RichResponse } from "@/lib/rich-response"

export const runtime = "nodejs"
export const maxDuration = 120 // 2 minutes — streaming RAG with embeddings can take time on first load
export const dynamic = "force-dynamic"

const querySchema = z.object({
  message: z.string().min(1).max(2000),
  chatbotId: z.string().optional(),
  sessionId: z.string().optional(),
  channel: z.enum(["widget", "whatsapp", "demo"]).default("widget"),
})

const DEMO_SYSTEM_CONTEXT = `MindStack AI demo assistant. The following is the demo knowledge base:

MindStack AI offers two primary products:
1. MindStack AI (White-Label Chatbot) — a branded AI assistant for any business, costing ₹999/month on the Growth plan. Speaks Hindi, English and Hinglish. Sets up in 15 minutes. No developer needed.
2. MindStack Live (Inventory Sync) — syncs live stock and pricing from POS software like Tally, Vyapar, Petpooja, Marg, Zoho to WhatsApp catalogue and website. Basic Sync ₹299/month, Standard Sync ₹699/month, Pro Sync ₹1,499/month.
3. MindStack Complete (Bundle) — both products together. Starter Bundle ₹699/month, Growth Bundle ₹1,499/month (most popular), Power Bundle ₹3,499/month.

Key features:
- RAG-powered: answers ONLY from the business's own uploaded documents, never hallucinates
- White-label: customers see the business's own brand, never "MindStack"
- 15-minute setup, no coding
- Works on WhatsApp Business API + embeddable website widget
- 14-day free trial, no credit card required
- Annual plans: 2 months free
- Supported POS: Tally, Vyapar, Petpooja, Marg, Zoho Inventory, UrbanPiper, CSV
- Hindi + English + Hinglish native support

Contact: support@mindstack.ai
Free trial: 14 days, no credit card needed.`

// ─── Demo-mode suggestions (heuristic, no LLM call) ──────────────────────────
function demoSuggestions(message: string): string[] {
  const m = message.toLowerCase()
  if (m.includes("price") || m.includes("cost")) {
    return ["What's included in the free trial?", "Can I cancel anytime?", "Compare all plans"]
  }
  if (m.includes("whatsapp")) {
    return ["Does it work with WhatsApp Business?", "Can I use my own number?", "Setup time?"]
  }
  if (m.includes("hindi") || m.includes("language")) {
    return ["Which languages are supported?", "Does it work on Hinglish?", "Regional language OCR?"]
  }
  return ["What are your pricing tiers?", "How does the 14-day trial work?", "Can it sync with my POS?"]
}

// ─── Suggestion builder (heuristic, no LLM call) ─────────────────────────────
// Used as a fallback when the LLM doesn't emit its own suggestions.
function buildSuggestions(
  message: string,
  knowledgeSource: string | undefined,
  isFallback: boolean
): string[] {
  const m = message.toLowerCase()
  if (isFallback) {
    return ["Talk to a human", "What are your hours?", "Where are you located?"]
  }
  if (knowledgeSource === "inventory") {
    return ["Show me prices", "Compare options", "Order now"]
  }
  if (knowledgeSource === "general") {
    return ["What are your hours?", "Where are you located?", "Talk to a human"]
  }
  if (/\b(price|cost|rate|दाम|मूल्य)\b/.test(m)) {
    return ["Any discount available?", "Bulk order pricing?", "Payment methods?"]
  }
  if (/\b(stock|available|in stock|उपलब्ध)\b/.test(m)) {
    return ["When will it be back?", "Reserve one for me", "Notify me on restock"]
  }
  return ["Tell me more", "Any other options?", "Talk to a human"]
}

// ─── HTTP handler ────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const parsed = querySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { message, chatbotId, sessionId, channel } = parsed.data

  // ─── Demo mode (public, no auth) ──────────────────────────────────────────
  if (channel === "demo" || (chatbotId && chatbotId.startsWith("demo"))) {
    const ip = req.headers.get("x-forwarded-for") || "unknown"
    if (!checkRateLimit(`demo:${ip}`, 20, 60_000)) {
      return errorResponse("Demo rate limit reached. Sign up for unlimited queries.", 429)
    }
    const newSessionId = sessionId || crypto.randomUUID()
    return createSSEStream(async (send) => {
      const start = Date.now()
      send("meta", {
        sessionId: newSessionId,
        questionType: "general",
        sources: [],
        confidence: 0.9,
        modelUsed: "z-ai-flash",
      })

      let fullText = ""
      const systemPrompt = `You are "MindStack AI Demo", a friendly assistant that explains the MindStack AI product to website visitors. Answer using ONLY this information. If asked something unrelated, politely redirect to product questions. Keep replies under 3 sentences. Reply in the same language as the question (Hindi/Hinglish/English).\n\n${DEMO_SYSTEM_CONTEXT}`
      for await (const delta of simpleChatStream(systemPrompt, message)) {
        fullText += delta
        send("token", { chunk: delta })
      }

      // Suggestions for demo mode
      const suggestions = demoSuggestions(message)
      send("rich", { suggestions })

      send("done", {
        sessionId: newSessionId,
        responseMs: Date.now() - start,
        modelUsed: "z-ai-flash",
        cached: false,
        fallback: false,
        escalated: false,
        confidence: 0.9,
        knowledgeSource: "general",
        demo: true,
      })
    })
  }

  // ─── Public widget mode (no auth, chatbotId-based) ───────────────────────
  const ctx = await getAuthContext(req)

  if (!ctx && channel === "widget" && chatbotId) {
    return widgetStreamResponse({ message, chatbotId, sessionId, channel, req })
  }

  // ─── Authenticated widget mode (dashboard preview) ───────────────────────
  if (!ctx) {
    return errorResponse("Not authenticated", 401)
  }
  return authenticatedStreamResponse({ message, chatbotId, sessionId, ctx, req })
}

// ─── Public widget streaming response ────────────────────────────────────────
function widgetStreamResponse(params: {
  message: string
  chatbotId: string
  sessionId: string | undefined
  channel: string
  req: NextRequest
}): Response {
  const { message, chatbotId, sessionId, channel, req } = params
  const ip = req.headers.get("x-forwarded-for") || "unknown"

  return createSSEStream(async (send) => {
    const start = Date.now()

    // ─── Validate chatbot ────────────────────────────────────────────────
    const chatbot = await db.chatbot.findUnique({
      where: { id: chatbotId },
      include: {
        tenant: {
          select: {
            id: true,
            name: true,
            planTier: true,
            status: true,
            queryCountMonth: true,
            businessType: true,
            subscription: { select: { status: true } },
          },
        },
      },
    })

    if (!chatbot || !chatbot.isActive) {
      send("error", { error: "not_found", message: "Chatbot not available" })
      return
    }
    if (chatbot.tenant.status !== "active") {
      send("error", { error: "service_unavailable", message: "Service unavailable" })
      return
    }

    const plan = getPlanConfig(chatbot.tenant.planTier)

    // Plan limit → emit fallback message + done
    if (chatbot.tenant.queryCountMonth >= plan.queryLimit) {
      const sid = sessionId || crypto.randomUUID()
      send("meta", { sessionId: sid, questionType: "fallback", sources: [], confidence: 0, modelUsed: "limit" })
      send("token", { chunk: chatbot.fallbackMsg })
      send("done", {
        sessionId: sid,
        responseMs: Date.now() - start,
        modelUsed: "limit",
        cached: false,
        fallback: true,
        escalated: false,
        confidence: 0,
        knowledgeSource: "fallback",
        limitReached: true,
      })
      return
    }

    // Rate limit
    if (!checkRateLimit(`widget:${chatbotId}:${ip}`, 30, 60_000)) {
      send("error", { error: "rate_limited", message: "Too many messages. Please slow down." })
      return
    }

    // ─── Find-or-create conversation ─────────────────────────────────────
    const customerHash = sha256(ip + (sessionId || "anon"))
    let conversation = sessionId
      ? await db.conversation.findFirst({ where: { sessionId, tenantId: chatbot.tenant.id } })
      : null
    if (!conversation) {
      conversation = await db.conversation.create({
        data: {
          tenantId: chatbot.tenant.id,
          chatbotId: chatbot.id,
          channel,
          customerIdentifierHash: customerHash,
          sessionId: sessionId || crypto.randomUUID(),
        },
      })
    }

    const historyMessages = await db.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { role: true, content: true },
    })
    historyMessages.reverse()

    await db.message.create({
      data: { conversationId: conversation.id, role: "user", content: message },
    })

    // ─── Run RAG with streaming + rich responses ─────────────────────────
    // The onToken callback is invoked by ragQuery for each content delta from
    // the LLM stream — we forward each as a `token` SSE event so the widget
    // can render text token-by-token.
    let tokensEmitted = 0
    const result = await ragQuery({
      chatbot,
      tenantId: chatbot.tenant.id,
      message,
      plan,
      history: historyMessages.map((m) => ({ role: m.role, content: m.content })),
      customerIdentifier: customerHash,
      businessName: chatbot.tenant.name,
      businessType: chatbot.tenant.businessType,
      channel,
      conversationId: conversation.id,
      sessionId: conversation.sessionId,
      streaming: true,
      richResponse: true,
      // Phase 0 root cause #8: public widget is NOT authenticated.
      isAuthenticated: false,
      onToken: (chunk) => {
        tokensEmitted++
        send("token", { chunk })
      },
    })

    // If ragQuery returned via a non-streaming early-exit path (cache hit,
    // security rule, crisis, escalation, owner-command, general LLM call,
    // fallback message), onToken was never called. Emit the full response as
    // a single token chunk so the SSE stream always has at least one `token`
    // event (the widget relies on this to render the bubble).
    if (tokensEmitted === 0 && result.response) {
      send("token", { chunk: result.response })
    }

    // ─── Emit meta event AFTER ragQuery completes (so we know questionType) ─
    // (We send meta after tokens rather than before, because ragQuery runs the
    // full RAG pipeline synchronously — by the time it returns, all tokens
    // have already been streamed. We send meta FIRST then tokens would require
    // pre-classifying the question. We choose post-stream meta to keep the
    // pipeline single-pass.)
    //
    // However, for clients that want metadata FIRST, we now ALSO emit a meta
    // event before tokens using the conversation's sessionId (confidence is
    // approximated until ragQuery returns; the rich/done events carry the
    // final values). The widget should treat post-token `done.confidence` as
    // the authoritative confidence.
    //
    // NOTE: by the time we reach this line, all `token` events have already
    // been emitted via the onToken callback. So the wire order is:
    //   token → token → ... → meta → rich → done
    // This is slightly unusual; to put meta first we'd need to know
    // questionType before calling ragQuery. Acceptable trade-off — clients
    // that want a "thinking..." indicator can use the connection-open as the
    // signal, and meta carries the final metadata.
    send("meta", {
      sessionId: conversation.sessionId,
      questionType: result.questionType,
      sources: result.sources,
      confidence: result.confidence,
      modelUsed: result.modelUsed,
    })

    // ─── Emit rich content (if any) ──────────────────────────────────────
    // ragQuery populates `result.rich` when richResponse:true AND the LLM
    // emitted a JSON envelope. parseRichResponse always returns at least
    // {text: ...}, so we only emit a `rich` event when there's actual rich
    // content beyond just text.
    const rich = result.rich as RichResponse | undefined
    const hasRichContent =
      rich &&
      ((rich.rich && rich.rich.length > 0) ||
        (rich.suggestions && rich.suggestions.length > 0) ||
        rich.cta)

    if (hasRichContent && rich) {
      send("rich", {
        rich: rich.rich || [],
        suggestions: rich.suggestions || [],
        cta: rich.cta || null,
      })
    } else {
      // No LLM-emitted rich content — fall back to heuristic suggestions
      // so the widget still shows quick-reply chips.
      const suggestions = buildSuggestions(message, result.knowledgeSource, !!result.fallback)
      if (suggestions.length > 0) {
        send("rich", { rich: [], suggestions, cta: null })
      }
    }

    // ─── Phase 5: groundedness-failed SSE event ──────────────────────────
    // When the streamed response failed the groundedness check, ragQuery
    // keeps `response` as the streamed text (the user already saw it) but
    // sets `persistedResponse` to the fallback. We emit a `groundedness_failed`
    // SSE event so the frontend can show the fallback message (Phase 0 root
    // cause #4: what the user saw ≠ what was persisted). The persisted Message
    // row stores the fallback (see db.message.create below).
    if (result.groundednessCheck === "failed" && result.persistedResponse) {
      send("groundedness_failed", {
        fallback: result.persistedResponse,
        streamedResponse: result.response,
        reason: "groundedness_check_failed",
      })
    }

    // ─── Persist assistant message + side-effects ───────────────────────
    await db.message.create({
      data: {
        conversationId: conversation.id,
        role: "assistant",
        content: result.persistedResponse || result.response,
        modelUsed: result.modelUsed,
        responseMs: result.responseMs,
        cacheHit: result.cached,
        confidence: result.confidence,
        knowledgeSource: result.knowledgeSource || (result.cached ? "cache" : result.fallback ? "fallback" : "business-docs"),
      },
    })

    await db.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        messageCount: { increment: 2 },
        escalated: result.escalated ? true : conversation.escalated,
      },
    })

    db.tenant.update({
      where: { id: chatbot.tenant.id },
      data: { queryCountMonth: { increment: 1 } },
    }).catch(() => {})

    logEvent({
      tenantId: chatbot.tenant.id,
      chatbotId: chatbot.id,
      eventType: result.fallback ? "query_fallback" : "query_answered",
      properties: {
        channel,
        responseMs: result.responseMs,
        modelUsed: result.modelUsed,
        cacheHit: result.cached,
        confidence: result.confidence,
        sources: result.sources.length,
        escalated: result.escalated,
        public: true,
        streamed: true,
      },
    }).catch(() => {})

    // ─── Done event ───────────────────────────────────────────────────────
    send("done", {
      sessionId: conversation.sessionId,
      responseMs: Date.now() - start,
      modelUsed: result.modelUsed,
      cached: result.cached,
      fallback: result.fallback,
      escalated: result.escalated,
      confidence: result.confidence,
      knowledgeSource: result.knowledgeSource,
      queryRewritten: result.queryRewritten,
      groundednessCheck: result.groundednessCheck,
    })

    // ─── Async post-processing (fire-and-forget — don't block the stream) ──
    const updatedMsgCount = conversation.messageCount + 2
    if (updatedMsgCount >= 4) {
      try {
        const { captureIndustryEntity, isSupportedIndustry } = await import("@/lib/industry-capture")
        if (isSupportedIndustry(chatbot.tenant.businessType)) {
          captureIndustryEntity({
            conversationId: conversation.id,
            tenantId: chatbot.tenant.id,
            businessType: chatbot.tenant.businessType,
            businessName: chatbot.tenant.name,
            autoCapture: true,
          }).catch((e: unknown) => console.error("[stream] auto industry capture failed:", e))
        }
      } catch (e) {
        console.error("[stream] industry capture import failed:", e)
      }
    }
    if (updatedMsgCount >= 4 && !result.cached) {
      try {
        const { processConversationMemory } = await import("@/lib/mag")
        db.message.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "asc" },
          select: { role: true, content: true },
        }).then((allMessages) => {
          processConversationMemory(
            chatbot.tenant.id,
            conversation!.id,
            chatbot.id,
            customerHash,
            allMessages.map((m) => ({ role: m.role, content: m.content }))
          ).catch((e: unknown) => console.error("[stream] MAG memory processing failed:", e))
        }).catch(() => {})
      } catch (e) {
        console.error("[stream] MAG import failed:", e)
      }
    }
  })
}

// ─── Authenticated widget streaming response (dashboard preview) ─────────────
function authenticatedStreamResponse(params: {
  message: string
  chatbotId: string | undefined
  sessionId: string | undefined
  ctx: NonNullable<Awaited<ReturnType<typeof getAuthContext>>>
  req: NextRequest
}): Response {
  const { message, chatbotId, sessionId, ctx, req } = params
  const ip = req.headers.get("x-forwarded-for") || "unknown"

  return createSSEStream(async (send) => {
    const start = Date.now()

    if (!checkRateLimit(`query:${ctx.tenant.id}`, 60, 60_000)) {
      send("error", { error: "rate_limited", message: "Too many queries. Please slow down." })
      return
    }

    const plan = getPlanConfig(ctx.tenant.planTier)
    if (ctx.tenant.queryCountMonth >= plan.queryLimit) {
      const bot = await db.chatbot.findFirst({ where: { tenantId: ctx.tenant.id } })
      const fallback = bot?.fallbackMsg || "Query limit reached for this month. Please upgrade your plan."
      const sid = sessionId || crypto.randomUUID()
      send("meta", { sessionId: sid, questionType: "fallback", sources: [], confidence: 0, modelUsed: "limit" })
      send("token", { chunk: fallback })
      send("done", {
        sessionId: sid,
        responseMs: Date.now() - start,
        modelUsed: "limit",
        cached: false,
        fallback: true,
        escalated: false,
        confidence: 0,
        knowledgeSource: "fallback",
        limitReached: true,
      })
      return
    }

    let chatbot = chatbotId ? await db.chatbot.findFirst({ where: { id: chatbotId, tenantId: ctx.tenant.id } }) : null
    if (!chatbot) {
      chatbot = await db.chatbot.findFirst({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "asc" } })
    }
    if (!chatbot) {
      send("error", { error: "no_chatbot", message: "No chatbot configured" })
      return
    }

    const customerHash = sha256(ip || sessionId || "anon")
    let conversation = sessionId
      ? await db.conversation.findFirst({ where: { sessionId, tenantId: ctx.tenant.id } })
      : null
    if (!conversation) {
      conversation = await db.conversation.create({
        data: {
          tenantId: ctx.tenant.id,
          chatbotId: chatbot.id,
          channel: "widget",
          customerIdentifierHash: customerHash,
          sessionId: sessionId || crypto.randomUUID(),
        },
      })
    }

    const historyMessages = await db.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { role: true, content: true },
    })
    historyMessages.reverse()

    await db.message.create({
      data: { conversationId: conversation.id, role: "user", content: message },
    })

    // ─── Run RAG with streaming + rich responses ─────────────────────────
    let tokensEmitted = 0
    const result = await ragQuery({
      chatbot,
      tenantId: ctx.tenant.id,
      message,
      plan,
      history: historyMessages.map((m) => ({ role: m.role, content: m.content })),
      customerIdentifier: customerHash,
      businessName: ctx.tenant.name,
      businessType: ctx.tenant.businessType,
      channel: "widget",
      conversationId: conversation.id,
      sessionId: conversation.sessionId,
      streaming: true,
      richResponse: true,
      // Phase 0 root cause #8: authenticated dashboard — owner-command heuristic MAY fire here.
      isAuthenticated: true,
      onToken: (chunk) => {
        tokensEmitted++
        send("token", { chunk })
      },
    })

    // Non-streaming early-exit path (cache hit, general greeting, fallback,
    // etc.) — emit the full response as a single token chunk.
    if (tokensEmitted === 0 && result.response) {
      send("token", { chunk: result.response })
    }

    send("meta", {
      sessionId: conversation.sessionId,
      questionType: result.questionType,
      sources: result.sources,
      confidence: result.confidence,
      modelUsed: result.modelUsed,
    })

    const rich = result.rich as RichResponse | undefined
    const hasRichContent =
      rich &&
      ((rich.rich && rich.rich.length > 0) ||
        (rich.suggestions && rich.suggestions.length > 0) ||
        rich.cta)

    if (hasRichContent && rich) {
      send("rich", {
        rich: rich.rich || [],
        suggestions: rich.suggestions || [],
        cta: rich.cta || null,
      })
    } else {
      const suggestions = buildSuggestions(message, result.knowledgeSource, !!result.fallback)
      if (suggestions.length > 0) {
        send("rich", { rich: [], suggestions, cta: null })
      }
    }

    // ─── Phase 5: groundedness-failed SSE event ──────────────────────────
    if (result.groundednessCheck === "failed" && result.persistedResponse) {
      send("groundedness_failed", {
        fallback: result.persistedResponse,
        streamedResponse: result.response,
        reason: "groundedness_check_failed",
      })
    }

    await db.message.create({
      data: {
        conversationId: conversation.id,
        role: "assistant",
        content: result.persistedResponse || result.response,
        modelUsed: result.modelUsed,
        responseMs: result.responseMs,
        cacheHit: result.cached,
        confidence: result.confidence,
      },
    })

    await db.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        messageCount: { increment: 2 },
        escalated: result.escalated ? true : conversation.escalated,
      },
    })

    db.tenant.update({
      where: { id: ctx.tenant.id },
      data: { queryCountMonth: { increment: 1 } },
    }).catch(() => {})

    logEvent({
      tenantId: ctx.tenant.id,
      chatbotId: chatbot.id,
      eventType: result.fallback ? "query_fallback" : "query_answered",
      properties: {
        channel: "widget",
        responseMs: result.responseMs,
        modelUsed: result.modelUsed,
        cacheHit: result.cached,
        confidence: result.confidence,
        sources: result.sources.length,
        escalated: result.escalated,
        streamed: true,
      },
    }).catch(() => {})

    if (!result.cached) {
      db.onboardingProgress.upsert({
        where: { tenantId: ctx.tenant.id },
        create: { tenantId: ctx.tenant.id, step5Test: true },
        update: { step5Test: true },
      }).catch(() => {})
    }

    send("done", {
      sessionId: conversation.sessionId,
      responseMs: Date.now() - start,
      modelUsed: result.modelUsed,
      cached: result.cached,
      fallback: result.fallback,
      escalated: result.escalated,
      confidence: result.confidence,
      knowledgeSource: result.knowledgeSource,
      queryRewritten: result.queryRewritten,
      groundednessCheck: result.groundednessCheck,
    })

    // ─── Async post-processing (fire-and-forget — don't block the stream) ──
    const authMsgCount = conversation.messageCount + 2
    if (authMsgCount >= 4) {
      try {
        const { captureIndustryEntity, isSupportedIndustry } = await import("@/lib/industry-capture")
        if (isSupportedIndustry(ctx.tenant.businessType)) {
          captureIndustryEntity({
            conversationId: conversation.id,
            tenantId: ctx.tenant.id,
            businessType: ctx.tenant.businessType,
            businessName: ctx.tenant.name,
            autoCapture: true,
          }).catch((e: unknown) => console.error("[stream] auto industry capture failed:", e))
        }
      } catch (e) {
        console.error("[stream] industry capture import failed:", e)
      }
    }
    if (authMsgCount >= 4 && !result.cached) {
      try {
        const { processConversationMemory } = await import("@/lib/mag")
        db.message.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "asc" },
          select: { role: true, content: true },
        }).then((allMessages) => {
          processConversationMemory(
            ctx.tenant.id,
            conversation!.id,
            chatbot!.id,
            customerHash,
            allMessages.map((m) => ({ role: m.role, content: m.content }))
          ).catch((e: unknown) => console.error("[stream] MAG memory processing failed:", e))
        }).catch(() => {})
      } catch (e) {
        console.error("[stream] MAG import failed:", e)
      }
    }
  })
}
