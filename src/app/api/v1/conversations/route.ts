import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/conversations ─────────────────────────────────────────────
// Lists conversations for the authenticated tenant. Phase 1 additions:
//   - the `channel` filter now also accepts `instagram` and `whatsapp_qr`
//     (previously only `whatsapp|widget|demo`).
//   - a new `connectedChannelId` filter to scope to one connected channel
//     ("messages from this WhatsApp number" / "messages from this IG
//     account" / "messages from this website widget").
//   - the response now includes `connectedChannelId` + a denormalized
//     `connectedChannel` snapshot (type + label + phoneNumber /
//     accountUsername) so the unified inbox can render the source column
//     without a second round-trip.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const search = req.nextUrl.searchParams.get("search") || ""
  const channel = req.nextUrl.searchParams.get("channel")
  const connectedChannelId = req.nextUrl.searchParams.get("connectedChannelId")
  const escalated = req.nextUrl.searchParams.get("escalated")
  const page = parseInt(req.nextUrl.searchParams.get("page") || "1")
  const pageSize = Math.min(50, parseInt(req.nextUrl.searchParams.get("pageSize") || "20"))

  const where: any = { tenantId: ctx.tenant.id }
  // channel filter — Phase 1 extends the allowed values to include
  // instagram + whatsapp_qr alongside the existing whatsapp|widget|demo.
  if (channel) where.channel = channel
  if (connectedChannelId) where.connectedChannelId = connectedChannelId
  if (escalated === "true") where.escalated = true

  const [conversations, total] = await Promise.all([
    db.conversation.findMany({
      where,
      orderBy: { lastMessageAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        chatbot: { select: { name: true } },
        connectedChannel: {
          select: { id: true, type: true, label: true, phoneNumber: true, accountUsername: true },
        },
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
      connectedChannelId: c.connectedChannelId,
      connectedChannel: c.connectedChannel
        ? {
            id: c.connectedChannel.id,
            type: c.connectedChannel.type,
            label: c.connectedChannel.label,
            phoneNumber: c.connectedChannel.phoneNumber,
            accountUsername: c.connectedChannel.accountUsername,
          }
        : null,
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
