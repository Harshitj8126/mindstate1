import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const yesterdayStart = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000)

  const [todayCount, monthCount, yesterdayCount, fallbackCount, escalationCount, totalConversations, activeChatbots, documentsCount, inventoryCount, events] = await Promise.all([
    db.analyticsEvent.count({
      where: { tenantId: ctx.tenant.id, eventType: "query_received", createdAt: { gte: todayStart } },
    }),
    db.analyticsEvent.count({
      where: { tenantId: ctx.tenant.id, eventType: { in: ["query_answered", "query_fallback"] }, createdAt: { gte: monthStart } },
    }),
    db.analyticsEvent.count({
      where: { tenantId: ctx.tenant.id, eventType: "query_received", createdAt: { gte: yesterdayStart, lt: todayStart } },
    }),
    db.analyticsEvent.count({
      where: { tenantId: ctx.tenant.id, eventType: "query_fallback", createdAt: { gte: monthStart } },
    }),
    db.analyticsEvent.count({
      where: { tenantId: ctx.tenant.id, eventType: "escalation_triggered", createdAt: { gte: monthStart } },
    }),
    db.conversation.count({ where: { tenantId: ctx.tenant.id } }),
    db.chatbot.count({ where: { tenantId: ctx.tenant.id, isActive: true } }),
    db.knowledgeDocument.count({ where: { tenantId: ctx.tenant.id, status: "active" } }),
    db.inventoryItem.count({ where: { tenantId: ctx.tenant.id } }),
    // last 7 days response times
    db.message.findMany({
      where: { conversation: { tenantId: ctx.tenant.id }, role: "assistant", createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
      select: { responseMs: true, cacheHit: true, knowledgeSource: true },
      take: 500,
    }),
  ])

  // Compute real KB vs LLM breakdown from Message.knowledgeSource
  const totalMessages = events.length
  const fromKB = events.filter((e) => e.knowledgeSource === "business-docs" || e.knowledgeSource === "inventory").length
  const fromLLM = events.filter((e) => e.knowledgeSource === "general").length
  const fromCache = events.filter((e) => e.knowledgeSource === "cache" || e.cacheHit).length
  const fromFallback = events.filter((e) => e.knowledgeSource === "fallback").length
  const kbPercent = totalMessages > 0 ? Math.round((fromKB / totalMessages) * 100) : 0
  const llmPercent = totalMessages > 0 ? Math.round((fromLLM / totalMessages) * 100) : 0

  const avgResponseMs = events.length > 0 ? Math.round(events.reduce((s, e) => s + e.responseMs, 0) / events.length) : 0
  const cacheHitRate = events.length > 0 ? Math.round((events.filter((e) => e.cacheHit).length / events.length) * 100) : 0
  const fallbackRate = monthCount > 0 ? Math.round((fallbackCount / monthCount) * 100) : 0
  const escalationRate = monthCount > 0 ? Math.round((escalationCount / monthCount) * 100) : 0
  const todayVsYesterday = yesterdayCount > 0 ? Math.round(((todayCount - yesterdayCount) / yesterdayCount) * 100) : todayCount > 0 ? 100 : 0

  const plan = getPlanConfig(ctx.tenant.planTier)

  return json({
    metrics: {
      queriesToday: todayCount,
      queriesThisMonth: monthCount,
      queriesYesterday: yesterdayCount,
      todayVsYesterdayPercent: todayVsYesterday,
      cacheHitRate,
      avgResponseMs,
      fallbackRate,
      escalationRate,
      totalConversations,
      activeChatbots,
      documentsCount,
      inventoryCount,
      // Real KB vs LLM breakdown from Message.knowledgeSource
      answerSourceBreakdown: {
        totalMessages,
        fromKnowledgeBase: fromKB,
        fromLLM: fromLLM,
        fromCache: fromCache,
        fromFallback: fromFallback,
        kbPercent,
        llmPercent,
        cachePercent: cacheHitRate,
        fallbackPercent: fallbackRate,
      },
    },
    usage: {
      queriesUsed: ctx.tenant.queryCountMonth,
      queryLimit: plan.queryLimit,
      usagePercent: plan.queryLimit > 0 ? Math.round((ctx.tenant.queryCountMonth / plan.queryLimit) * 100) : 0,
      plan: plan.name,
      planTier: ctx.tenant.planTier,
    },
    plan: plan,
  })
}
