import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent, checkRateLimit } from "@/lib/api-helpers"
import { ragQuery } from "@/lib/ai"
import { sha256 } from "@/lib/auth"
import { trackAiUsage, checkAiUsageLimit } from "@/lib/usage-service-v2"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 120 // 2 minutes — RAG with embeddings + reranking can take 30-60s on first load

const querySchema = z.object({
  message: z.string().min(1).max(2000),
  chatbotId: z.string().optional(),
  sessionId: z.string().optional(),
  // Phase 1 — extended channel enum: now includes instagram + whatsapp_qr
  // alongside the original widget|whatsapp|demo. The instagram + whatsapp_qr
  // lanes are auth-only (they're not part of the public widget flow), so the
  // public-widget branch below still keys off `channel === "widget"`.
  channel: z.enum(["widget", "whatsapp", "demo", "instagram", "whatsapp_qr"]).default("widget"),
  // Phase 1 — for instagram + whatsapp_qr channels, the caller passes the
  // connectedChannelId so we can tag the Conversation row to the specific
  // connected number / IG account. Ignored for widget|whatsapp|demo.
  connectedChannelId: z.string().optional(),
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
  const { message, chatbotId, sessionId, channel, connectedChannelId } = parsed.data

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
      modelUsed: "z-ai-flash",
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
            businessType: true,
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
    let conversationWasCreated = false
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
      conversationWasCreated = true
    }

    const historyMessages = await db.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { role: true, content: true },
    })
    historyMessages.reverse()

    const userMessage = await db.message.create({
      data: { conversationId: conversation.id, role: "user", content: message },
      select: { id: true, role: true, content: true, createdAt: true, conversationId: true },
    })

    // ─── Phase 8 — emit conversation.created + message.created events ─────────
    ;(async () => {
      try {
        const { emitEvent } = await import("@/lib/event-emitter")
        if (conversationWasCreated) {
          await emitEvent(chatbot.tenant.id, "conversation.created", {
            conversation: {
              id: conversation.id,
              channel: conversation.channel,
              sessionId: conversation.sessionId,
            },
          })
        }
        await emitEvent(chatbot.tenant.id, "message.created", {
          message: {
            id: userMessage.id,
            conversationId: conversation.id,
            role: userMessage.role,
            content: userMessage.content,
            createdAt: userMessage.createdAt.toISOString(),
          },
          conversation: {
            id: conversation.id,
            channel: conversation.channel,
          },
          channel: { type: channel },
        })
      } catch (e: any) {
        console.error("[query] emitEvent failed:", e?.message || e)
      }
    })()

    // ─── Phase 5 — AI agent lifecycle ───────────────────────────────────────
    // Check whether the AI agent should respond to this customer message
    // (engagement rules + acknowledgment filter + LLM assessment + response
    // delay + teammate-take-over check). If the AI should NOT respond, we
    // return a no-op response (empty body) — the customer's "ok" / "thanks"
    // doesn't warrant a reply. If a teammate paused the AI during the
    // response delay, we also skip the AI response (the human is taking
    // over). Otherwise we proceed with ragQuery + finishComposing in a
    // finally block.
    let aiAgentLifecycle: { finishComposing: () => Promise<void> } | null = null
    try {
      const { runLifecycleForCustomerMessage } = await import("@/lib/ai-agent-service")
      const lifecycle = await runLifecycleForCustomerMessage({
        tenantId: chatbot.tenant.id,
        conversationId: conversation.id,
        message,
      })
      if (lifecycle.action === "skip" || lifecycle.action === "paused") {
        // AI should not respond — return a no-op.
        return json({
          response: "",
          cached: false,
          modelUsed: "ai-agent-skip",
          responseMs: Date.now() - start,
          confidence: 0,
          sources: [],
          escalated: false,
          fallback: false,
          sessionId: conversation.sessionId,
          aiAgentSkipped: true,
          aiAgentReason: lifecycle.reason,
        })
      }
      aiAgentLifecycle = { finishComposing: lifecycle.finishComposing }
    } catch (e: any) {
      // If the AI agent service fails, fall through to the normal ragQuery
      // path — never break the chatbot response because of a state-machine
      // error. Log it + continue.
      console.error("[query] AI agent lifecycle failed (public widget):", e?.message || e)
    }

    // Phase 9: pre-flight AI usage limit check. If the tenant has hit their
    // monthly AI-usage allowance, return a clear 402 with a structured error
    // instead of silently failing or letting the LLM call go through.
    const aiCheck = await checkAiUsageLimit(chatbot.tenant.id, 1)
    if (!aiCheck.ok) {
      return json({
        error: aiCheck.message || "AI usage limit reached",
        errorCode: "usage_limit_reached",
        metric: "ai_usage",
        used: aiCheck.used,
        limit: aiCheck.limit,
        fallback: true,
        response: "I'm sorry, this business has reached its monthly AI usage limit. Please contact the business directly or try again next month.",
        responseMs: 0,
        modelUsed: "limit-reached",
        cacheHit: false,
      }, 402)
    }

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
      // Phase 0 root cause #8: the public widget is NOT authenticated —
      // the owner-command heuristic must NOT fire on customer queries.
      isAuthenticated: false,
    })

    try {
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
    } finally {
      // Always finish composing so the AI agent state machine is reset to
      // "watching" — even if ragQuery or the message persistence failed.
      if (aiAgentLifecycle) await aiAgentLifecycle.finishComposing()
    }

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

    // Phase 9: also increment the ai_usage meter (the unified LLM-call counter).
    trackAiUsage(chatbot.tenant.id, 1).catch(() => {})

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

        // Phase 3 — Fire automation rules fire-and-forget. Don't block the
    // response on automation — the chatbot response goes back to the
    // customer regardless of what the automation engine does.
    ;(async () => {
      try {
        const { evaluateRules } = await import("@/lib/automation-engine")
        await evaluateRules(chatbot.tenant.id, {
          type: "message_received",
          conversationId: conversation.id,
          messageId: userMessage.id,
          message,
          channel,
          connectedChannelId: undefined,
          customerIdentifierHash: customerHash,
        })
      } catch (e) {
        console.error("[query] automation engine failed (public widget):", e)
      }
    })()

    // Auto-capture industry-specific lead data after meaningful conversations
    // (4+ messages = 2+ user turns). Works for ALL business types — restaurant,
    // medical, salon, travel, auto, retail, electronics, real estate.
    // Delegates to /src/lib/industry-capture.ts which dispatches to the right
    // industry handler + LLM extraction prompt + Prisma entity.
    const updatedMsgCount = conversation.messageCount + 2  // +2 for the user msg + assistant msg we just added
    if (updatedMsgCount >= 4) {
      try {
        const { captureIndustryEntity, isSupportedIndustry } = await import("@/lib/industry-capture")
        if (isSupportedIndustry(chatbot.tenant.businessType)) {
          await captureIndustryEntity({
            conversationId: conversation.id,
            tenantId: chatbot.tenant.id,
            businessType: chatbot.tenant.businessType,
            businessName: chatbot.tenant.name,
            autoCapture: true,
          })
        }
      } catch (e) {
        console.error("[query] auto industry capture failed:", e)
      }
    }

    // MAG: Process conversation memory after every 4+ message conversation (ALL business types)
    // Extracts key facts and summarizes the conversation for future reference
    if (updatedMsgCount >= 4 && !result.cached) {
      try {
        const { processConversationMemory } = await import("@/lib/mag")
        // Fetch all messages including the latest two
        const allMessages = await db.message.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "asc" },
          select: { role: true, content: true },
        })
        await processConversationMemory(
          chatbot.tenant.id,
          conversation.id,
          chatbot.id,
          customerHash,
          allMessages.map((m) => ({ role: m.role, content: m.content }))
        )
      } catch (e) {
        console.error("[query] MAG memory processing failed:", e)
      }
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

  // Phase 1 — for instagram + whatsapp_qr channels, validate the
  // connectedChannelId belongs to the tenant + matches the channel type,
  // then tag the Conversation row to it. For widget|whatsapp|demo this is
  // skipped (no ConnectedChannel tagging on the legacy lanes).
  let verifiedConnectedChannelId: string | undefined
  if ((channel === "instagram" || channel === "whatsapp_qr") && connectedChannelId) {
    const linkedChannel = await db.connectedChannel.findFirst({
      where: { id: connectedChannelId, tenantId: ctx.tenant.id, type: channel },
    })
    if (linkedChannel) {
      verifiedConnectedChannelId = linkedChannel.id
    }
  }

  if (!conversation) {
    conversation = await db.conversation.create({
      data: {
        tenantId: ctx.tenant.id,
        chatbotId: chatbot.id,
        channel,
        customerIdentifierHash: customerHash,
        sessionId: sessionId || crypto.randomUUID(),
        ...(verifiedConnectedChannelId ? { connectedChannelId: verifiedConnectedChannelId } : {}),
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

  const userMessage = await db.message.create({
    data: { conversationId: conversation.id, role: "user", content: message },
    select: { id: true, role: true, content: true, createdAt: true, conversationId: true },
  })

  // ─── Phase 8 — emit message.created event (authenticated dashboard preview) ─
  ;(async () => {
    try {
      const { emitEvent } = await import("@/lib/event-emitter")
      await emitEvent(ctx.tenant.id, "message.created", {
        message: {
          id: userMessage.id,
          conversationId: conversation.id,
          role: userMessage.role,
          content: userMessage.content,
          createdAt: userMessage.createdAt.toISOString(),
        },
        conversation: {
          id: conversation.id,
          channel: conversation.channel,
        },
        channel: verifiedConnectedChannelId ? { id: verifiedConnectedChannelId, type: channel } : { type: channel },
      })
    } catch (e: any) {
      console.error("[query] emitEvent (auth) failed:", e?.message || e)
    }
  })()

  // ─── Phase 5 — AI agent lifecycle (authenticated dashboard preview) ─────
  // Same flow as the public widget branch above, with one difference:
  // `isAuthenticated: true` is passed to ragQuery so Stage 0d owner-command
  // detection can fire (the dashboard is the only context where the owner
  // issues natural-language commands; customers using the public widget /
  // WhatsApp / Instagram never do — Phase 0 root cause #8).
  let aiAgentLifecycle: { finishComposing: () => Promise<void> } | null = null
  try {
    const { runLifecycleForCustomerMessage } = await import("@/lib/ai-agent-service")
    const lifecycle = await runLifecycleForCustomerMessage({
      tenantId: ctx.tenant.id,
      conversationId: conversation.id,
      message,
    })
    if (lifecycle.action === "skip" || lifecycle.action === "paused") {
      return json({
        response: "",
        cached: false,
        modelUsed: "ai-agent-skip",
        responseMs: Date.now() - start,
        confidence: 0,
        sources: [],
        escalated: false,
        fallback: false,
        sessionId: conversation.sessionId,
        aiAgentSkipped: true,
        aiAgentReason: lifecycle.reason,
      })
    }
    aiAgentLifecycle = { finishComposing: lifecycle.finishComposing }
  } catch (e: any) {
    console.error("[query] AI agent lifecycle failed (authenticated):", e?.message || e)
  }

  // Phase 9: pre-flight AI usage limit check (authenticated owner path).
  const aiCheck = await checkAiUsageLimit(ctx.tenant.id, 1)
  if (!aiCheck.ok) {
    return json({
      error: aiCheck.message || "AI usage limit reached",
      errorCode: "usage_limit_reached",
      metric: "ai_usage",
      used: aiCheck.used,
      limit: aiCheck.limit,
      fallback: true,
      response: "You've reached your monthly AI usage limit. Buy more AI usage add-on or upgrade your plan to continue.",
      responseMs: Date.now() - start,
      modelUsed: "limit-reached",
      cached: false,
      cacheHit: false,
      sessionId: conversation.sessionId,
    }, 402)
  }

  const result = await ragQuery({
    chatbot,
    tenantId: ctx.tenant.id,
    message,
    plan,
    history: historyMessages.map((m) => ({ role: m.role, content: m.content })),
    customerIdentifier: customerHash,
    businessName: ctx.tenant.name,
    businessType: ctx.tenant.businessType,
    channel,
    conversationId: conversation.id,
    sessionId: conversation.sessionId,
    // Phase 0 root cause #8: the authenticated dashboard IS the owner's
    // context — owner-command heuristic MAY fire here. Combined with the
    // `channel === "widget"` check inside looksLikeOwnerCommand, this gates
    // Stage 0d to only the authenticated widget path.
    isAuthenticated: true,
  })

  try {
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
  } finally {
    if (aiAgentLifecycle) await aiAgentLifecycle.finishComposing()
  }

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

  // Phase 9: also increment the ai_usage meter.
  trackAiUsage(ctx.tenant.id, 1).catch(() => {})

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

  // Phase 3 — Fire automation rules fire-and-forget. Don't block the
  // response on automation — the chatbot response goes back to the
  // customer regardless of what the automation engine does.
  ;(async () => {
    try {
      const { evaluateRules } = await import("@/lib/automation-engine")
      await evaluateRules(ctx.tenant.id, {
        type: "message_received",
        conversationId: conversation.id,
        messageId: userMessage.id,
        message,
        channel,
        connectedChannelId: verifiedConnectedChannelId || undefined,
        customerIdentifierHash: customerHash,
      })
    } catch (e) {
      console.error("[query] automation engine failed (authenticated):", e)
    }
  })()

  // ─── Phase 7 — Opt-out detection (requirement 11) ─────────────────────
  ;(async () => {
    try {
      const { detectOptOutPhrase, addOptOut } = await import("@/lib/safe-send-service")
      const phrase = detectOptOutPhrase(message || "", true)
      if (phrase) {
        // We don't have the raw customer phone on the widget path — the
        // conversation is identified by the customer hash. The opt-out
        // record is keyed on phone (or contactId); if neither is available
        // we still record the opt-out by contactId alone (broadcasts filter
        // by contact OR phone). Pass `null` as the phone when we have no
        // digit identifier.
        const contact = conversation.contactId
          ? await db.contact.findFirst({
              where: { tenantId: ctx.tenant.id, id: conversation.contactId },
              select: { phone: true },
            })
          : null
        await addOptOut(
          ctx.tenant.id,
          contact?.phone || null,
          channel === "whatsapp_qr" ? "whatsapp" : channel,
          phrase,
          conversation.contactId || undefined,
        )
      }
    } catch (e) {
      console.error("[query] opt-out persist failed:", e)
    }
  })()

  if (!result.cached) {
    db.onboardingProgress.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, step5Test: true },
      update: { step5Test: true },
    }).catch(() => {})
  }

  // Auto-capture industry-specific lead data after meaningful conversations
  // (4+ messages). Works for ALL business types — same unified pipeline as the
  // public widget branch above. Real estate → CrmLead, restaurant →
  // RestReservation, etc.
  const authMsgCount = conversation.messageCount + 2
  if (authMsgCount >= 4) {
    try {
      const { captureIndustryEntity, isSupportedIndustry } = await import("@/lib/industry-capture")
      if (isSupportedIndustry(ctx.tenant.businessType)) {
        await captureIndustryEntity({
          conversationId: conversation.id,
          tenantId: ctx.tenant.id,
          businessType: ctx.tenant.businessType,
          businessName: ctx.tenant.name,
          autoCapture: true,
        })
      }
    } catch (e) {
      console.error("[query] auto industry capture failed:", e)
    }
  }

  // MAG: Process conversation memory after every 4+ message conversation (ALL business types)
  if (authMsgCount >= 4 && !result.cached) {
    try {
      const { processConversationMemory } = await import("@/lib/mag")
      const allMessages = await db.message.findMany({
        where: { conversationId: conversation.id },
        orderBy: { createdAt: "asc" },
        select: { role: true, content: true },
      })
      await processConversationMemory(
        ctx.tenant.id,
        conversation.id,
        chatbot.id,
        customerHash,
        allMessages.map((m) => ({ role: m.role, content: m.content }))
      )
    } catch (e) {
      console.error("[query] MAG memory processing failed:", e)
    }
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
