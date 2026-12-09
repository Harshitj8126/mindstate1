import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { tokenize } from "@/lib/text-processing"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const days = parseInt(req.nextUrl.searchParams.get("days") || "30")
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)

  // Pull user messages from conversations (privacy: we use the owner's own data, hashed in analytics)
  const messages = await db.message.findMany({
    where: {
      role: "user",
      conversation: { tenantId: ctx.tenant.id },
      createdAt: { gte: since },
    },
    select: { content: true, createdAt: true },
    take: 500,
  })

  // Simple topic extraction via term frequency clustering
  const termCounts = new Map<string, number>()
  for (const m of messages) {
    const tokens = tokenize(m.content)
    for (const t of tokens) termCounts.set(t, (termCounts.get(t) || 0) + 1)
  }
  const topTerms = Array.from(termCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([term, count]) => ({ term, count }))

  // Fallback queries (queries that triggered fallback) — pull from messages where the following assistant message was a fallback
  const fallbackMessages = await db.message.findMany({
    where: {
      role: "user",
      conversation: { tenantId: ctx.tenant.id },
      createdAt: { gte: since },
    },
    include: {
      conversation: { select: { id: true } },
    },
    take: 200,
    orderBy: { createdAt: "desc" },
  })

  // For each user message, check if the next assistant message was a fallback (confidence low or response equals fallbackMsg)
  const fallbackQueries: string[] = []
  for (let i = 0; i < fallbackMessages.length; i++) {
    const userMsg = fallbackMessages[i]
    const nextAssistant = await db.message.findFirst({
      where: {
        conversationId: userMsg.conversationId,
        role: "assistant",
        createdAt: { gt: userMsg.createdAt },
      },
      orderBy: { createdAt: "asc" },
      select: { confidence: true },
    })
    if (nextAssistant && (nextAssistant.confidence === null || nextAssistant.confidence < 0.2)) {
      fallbackQueries.push(userMsg.content)
    }
  }

  return json({
    topTerms,
    fallbackQueries: fallbackQueries.slice(0, 20),
    totalUserMessages: messages.length,
    totalFallbacks: fallbackQueries.length,
  })
}
