import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// ─── GET /api/v1/channels/events ────────────────────────────────────────────
// Lists ChannelEvent rows for the authenticated tenant — the per-tenant
// channel lifecycle log. Phase 3 automation hooks subscribe to this stream
// to trigger rules ("if channel disconnects → page owner"). For now, the
// dashboard's "Activity" tab uses it to show a timeline of connect /
// disconnect / sync events.
//
// Query params:
//   - channelType  whatsapp_qr | instagram | website
//   - eventType    connected | disconnected | qr_generated | ...
//   - channelId    filter to a specific ConnectedChannel
//   - since        ISO timestamp (lower bound on createdAt)
//   - until        ISO timestamp (upper bound on createdAt)
//   - page / pageSize   pagination (max 100 per page)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const channelType = req.nextUrl.searchParams.get("channelType")
  const eventType = req.nextUrl.searchParams.get("eventType")
  const channelId = req.nextUrl.searchParams.get("channelId")
  const since = req.nextUrl.searchParams.get("since")
  const until = req.nextUrl.searchParams.get("until")
  const page = Math.max(1, parseInt(req.nextUrl.searchParams.get("page") || "1"))
  const pageSize = Math.min(100, parseInt(req.nextUrl.searchParams.get("pageSize") || "50"))

  const where: any = { tenantId: ctx.tenant.id }
  if (channelType) where.channelType = channelType
  if (eventType) where.eventType = eventType
  if (channelId) where.connectedChannelId = channelId
  if (since || until) {
    where.createdAt = {}
    if (since) where.createdAt.gte = new Date(since)
    if (until) where.createdAt.lte = new Date(until)
  }

  const [events, total] = await Promise.all([
    db.channelEvent.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.channelEvent.count({ where }),
  ])

  return json({
    events: events.map((e) => ({
      id: e.id,
      channelId: e.connectedChannelId,
      channelType: e.channelType,
      eventType: e.eventType,
      data: e.eventData ? safeParse(e.eventData) : null,
      createdAt: e.createdAt.toISOString(),
    })),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  })
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}
