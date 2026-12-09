import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const granularity = req.nextUrl.searchParams.get("granularity") || "day" // hour | day
  const days = parseInt(req.nextUrl.searchParams.get("days") || "30")

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const events = await db.analyticsEvent.findMany({
    where: {
      tenantId: ctx.tenant.id,
      eventType: { in: ["query_answered", "query_fallback"] },
      createdAt: { gte: since },
    },
    select: { createdAt: true, eventType: true },
  })

  // Bucket the events
  const buckets = new Map<string, { count: number; fallback: number; answered: number }>()
  for (const ev of events) {
    let key: string
    if (granularity === "hour") {
      key = `${ev.createdAt.toISOString().slice(0, 13)}:00` // YYYY-MM-DDTHH:00
    } else {
      key = ev.createdAt.toISOString().slice(0, 10) // YYYY-MM-DD
    }
    const b = buckets.get(key) || { count: 0, fallback: 0, answered: 0 }
    b.count++
    if (ev.eventType === "query_fallback") b.fallback++
    else b.answered++
    buckets.set(key, b)
  }

  const series = Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, v]) => ({ date: key, ...v }))

  // Channel breakdown
  const conversations = await db.conversation.groupBy({
    by: ["channel"],
    where: { tenantId: ctx.tenant.id, createdAt: { gte: since } },
    _count: true,
  })

  return json({
    granularity,
    days,
    series,
    channels: conversations.map((c) => ({ channel: c.channel, count: c._count })),
    total: events.length,
  })
}
