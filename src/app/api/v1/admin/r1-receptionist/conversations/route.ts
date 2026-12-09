import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext } from "@/lib/api-helpers"

export async function GET(req: Request) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const url = new URL(req.url)
  const date = url.searchParams.get("date") || new Date().toISOString().split("T")[0]
  const start = new Date(date)
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)

  const conversations = await db.conversation.findMany({
    where: { tenantId: ctx.tenantId, channel: "whatsapp", startedAt: { gte: start, lt: end } },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    include: {
      conversationState: { select: { lastIntent: true, confidenceScore: true, activeFlow: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, createdAt: true } },
    },
  })

  const conversationIds = conversations.map((c) => c.id)
  const escalations = await db.aiEscalationLog.findMany({
    where: { tenantId: ctx.tenantId, conversationId: { in: conversationIds } },
    select: { conversationId: true, status: true },
  })
  const escalationMap = new Map(escalations.map((e) => [e.conversationId, e.status]))

  return NextResponse.json({
    conversations: conversations.map((c) => ({
      id: c.id,
      customerPhone: (c.customerIdentifierHash || "").slice(0, 8) + "...",
      lastIntent: c.conversationState?.lastIntent,
      confidence: c.conversationState?.confidenceScore,
      activeFlow: c.conversationState?.activeFlow,
      escalated: c.escalated || escalationMap.has(c.id),
      escalationStatus: escalationMap.get(c.id),
      lastMessage: c.messages[0]?.content?.slice(0, 100),
      lastMessageAt: c.lastMessageAt,
      messageCount: c.messageCount,
    })),
  })
}
