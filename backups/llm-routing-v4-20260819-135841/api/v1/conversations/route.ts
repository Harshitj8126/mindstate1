import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const search = req.nextUrl.searchParams.get("search") || ""
  const channel = req.nextUrl.searchParams.get("channel")
  const escalated = req.nextUrl.searchParams.get("escalated")
  const page = parseInt(req.nextUrl.searchParams.get("page") || "1")
  const pageSize = Math.min(50, parseInt(req.nextUrl.searchParams.get("pageSize") || "20"))

  const where: any = { tenantId: ctx.tenant.id }
  if (channel) where.channel = channel
  if (escalated === "true") where.escalated = true

  const [conversations, total] = await Promise.all([
    db.conversation.findMany({
      where,
      orderBy: { lastMessageAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        chatbot: { select: { name: true } },
        messages: { orderBy: { createdAt: "asc" }, take: 1, select: { content: true } },
      },
    }),
    db.conversation.count({ where }),
  ])

  return json({
    conversations: conversations.map((c) => ({
      id: c.id,
      channel: c.channel,
      sessionId: c.sessionId,
      startedAt: c.startedAt.toISOString(),
      lastMessageAt: c.lastMessageAt.toISOString(),
      messageCount: c.messageCount,
      escalated: c.escalated,
      resolved: c.resolved,
      chatbotName: c.chatbot.name,
      preview: c.messages[0]?.content?.slice(0, 100) || "",
    })),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  })
}
