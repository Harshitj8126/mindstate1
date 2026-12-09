import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent, checkRateLimit } from "@/lib/api-helpers"
import { ragQuery } from "@/lib/ai"
import { sha256 } from "@/lib/auth"
import { z } from "zod"

const querySchema = z.object({
  message: z.string().min(1).max(2000),
  chatbotId: z.string().optional(),
  sessionId: z.string().optional(),
  channel: z.enum(["widget", "whatsapp", "demo"]).default("widget"),
})

// Public demo knowledge — used when no auth and chatbotId starts with "demo"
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
- Pricing tiers: Student (Free), Starter ₹499, Growth ₹999 (most popular), Professional ₹1,999, Business ₹4,999

Contact: support@mindstack.ai
Free trial: 14 days, no credit card needed.`

export async function POST(req: NextRequest) {
  const start = Date.now()
  const body = await req.json().catch(() => ({}))
  const parsed = querySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  const { message, chatbotId, sessionId, channel } = parsed.data

  // ─── Public demo mode ─────────────────────────────────────────────────────
  if (channel === "demo" || (chatbotId && chatbotId.startsWith("demo"))) {
    const ip = req.headers.get("x-forwarded-for") || "unknown"
    if (!checkRateLimit(`demo:${ip}`, 20, 60_000)) {
      return errorResponse("Demo rate limit reached. Sign up for unlimited queries.", 429)
    }
    const { simpleChat } = await import("@/lib/ai")
    const response = await simpleChat(
      `You are "MindStack AI Demo", a friendly assistant that explains the MindStack AI product to website visitors. Answer using ONLY this information. If asked something unrelated, politely redirect to product questions. Keep replies under 3 sentences. Reply in the same language as the question (Hindi/Hinglish/English).\n\n${DEMO_SYSTEM_CONTEXT}`,
      message
    )
    return json({
      response,
      cached: false,
      modelUsed: "gemini-flash",
      responseMs: Date.now() - start,
      confidence: 0.9,
      sources: [],
      escalated: false,
      fallback: false,
      demo: true,
    })
  }

  // ─── Public widget mode (no auth — for embedded widgets on customer sites) ─
  // A widget query is public if: channel === "widget" AND a chatbotId is provided
  // AND no valid auth session exists.
  const ctx = await getAuthContext(req)

  if (!ctx && channel === "widget" && chatbotId) {
    // Public widget query — validate the chatbot is active and tenant is subscribed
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
            subscription: { select: { status: true } },
          },
        },
      },
    })

    if (!chatbot || !chatbot.isActive) {
      return errorResponse("Chatbot not available", 404)
    }
    if (chatbot.tenant.status !== "active") {
      return errorResponse("Service unavailable", 403)
    }

    const plan = getPlanConfig(chatbot.tenant.planTier)

    // Plan limit check — return fallback, not error
    if (chatbot.tenant.queryCountMonth >= plan.queryLimit) {
      return json({
        response: chatbot.fallbackMsg,
        cached: false,
        modelUsed: "limit",
        responseMs: Date.now() - start,
        confidence: 0,
        sources: [],
        escalated: false,
        fallback: true,
        limitReached: true,
        sessionId: sessionId || crypto.randomUUID(),
      })
    }

    // Rate limit per chatbot (public)
    const ip = req.headers.get("x-forwarded-for") || "unknown"
    if (!checkRateLimit(`widget:${chatbotId}:${ip}`, 30, 60_000)) {
      return errorResponse("Too many messages. Please slow down.", 429)
    }

    // Find or create conversation
    const customerHash = sha256(ip + sessionId || "anon")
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

    const result = await ragQuery({
      chatbot,
      tenantId: chatbot.tenant.id,
      message,
      plan,
      history: historyMessages.map((m) => ({ role: m.role, content: m.content })),
    })

    await db.message.create({
      data: {
        conversationId: conversation.id,
        role: "assistant",
        content: result.response,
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
      },
    }).catch(() => {})

    return json({
      response: result.response,
      cached: result.cached,
      modelUsed: result.modelUsed,
      responseMs: result.responseMs,
      confidence: result.confidence,
      sources: result.sources,
      escalated: result.escalated,
      fallback: result.fallback,
      sessionId: conversation.sessionId,
      queryRewritten: result.queryRewritten,
      groundednessCheck: result.groundednessCheck,
      knowledgeSource: result.knowledgeSource,
    })
  }

  // ─── Authenticated mode (dashboard preview, owner testing) ────────────────
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!checkRateLimit(`query:${ctx.tenant.id}`, 60, 60_000)) {
    return errorResponse("Too many queries. Please slow down.", 429)
  }

  const plan = getPlanConfig(ctx.tenant.planTier)
  if (ctx.tenant.queryCountMonth >= plan.queryLimit) {
    const bot = await db.chatbot.findFirst({ where: { tenantId: ctx.tenant.id } })
    return json({
      response: bot?.fallbackMsg || "Query limit reached for this month. Please upgrade your plan.",
      cached: false,
      modelUsed: "limit",
      responseMs: Date.now() - start,
      confidence: 0,
      sources: [],
      escalated: false,
      fallback: true,
      limitReached: true,
    })
  }

  let chatbot = chatbotId ? await db.chatbot.findFirst({ where: { id: chatbotId, tenantId: ctx.tenant.id } }) : null
  if (!chatbot) {
    chatbot = await db.chatbot.findFirst({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "asc" } })
  }
  if (!chatbot) return errorResponse("No chatbot configured", 400)

  const customerHash = sha256(req.headers.get("x-forwarded-for") || sessionId || "anon")
  let conversation = sessionId
    ? await db.conversation.findFirst({ where: { sessionId, tenantId: ctx.tenant.id } })
    : null
  if (!conversation) {
    conversation = await db.conversation.create({
      data: {
        tenantId: ctx.tenant.id,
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

  const result = await ragQuery({
    chatbot,
    tenantId: ctx.tenant.id,
    message,
    plan,
    history: historyMessages.map((m) => ({ role: m.role, content: m.content })),
  })

  await db.message.create({
    data: {
      conversationId: conversation.id,
      role: "assistant",
      content: result.response,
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
      channel,
      responseMs: result.responseMs,
      modelUsed: result.modelUsed,
      cacheHit: result.cached,
      confidence: result.confidence,
      sources: result.sources.length,
      escalated: result.escalated,
    },
  }).catch(() => {})

  if (!result.cached) {
    db.onboardingProgress.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, step5Test: true },
      update: { step5Test: true },
    }).catch(() => {})
  }

  return json({
    response: result.response,
    cached: result.cached,
    modelUsed: result.modelUsed,
    responseMs: result.responseMs,
    confidence: result.confidence,
    sources: result.sources,
    escalated: result.escalated,
    fallback: result.fallback,
    sessionId: conversation.sessionId,
    queryRewritten: result.queryRewritten,
    groundednessCheck: result.groundednessCheck,
    knowledgeSource: result.knowledgeSource,
  })
}
