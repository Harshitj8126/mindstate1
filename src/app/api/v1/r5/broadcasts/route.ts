import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r5/broadcasts — list R5's broadcasts with performance metrics
//
// Returns Broadcast rows that were created by R5 (linked via R5CampaignPerformance)
// + their delivery metrics (sentCount, deliveredCount, readCount, replyCount,
// conversionCount, revenueAttributed, cost).

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    // Load all R5CampaignPerformance rows with a broadcastId
    const perfRows = await db.r5CampaignPerformance.findMany({
      where: { tenantId: ctx.tenantId, broadcastId: { not: null } },
      select: {
        broadcastId: true, proposalId: true, abTestVariant: true,
        sentCount: true, deliveredCount: true, failedCount: true, readCount: true,
        replyCount: true, conversionCount: true, revenueAttributed: true, costPaise: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    })

    const broadcastIds = perfRows.map((r) => r.broadcastId).filter(Boolean) as string[]
    if (broadcastIds.length === 0) {
      return NextResponse.json({ broadcasts: [], total: 0 })
    }

    // Load the Broadcast rows
    const broadcasts = await db.broadcast.findMany({
      where: { tenantId: ctx.tenantId, id: { in: broadcastIds } },
      select: {
        id: true, name: true, message: true, status: true,
        recipientCount: true, sentCount: true, deliveredCount: true,
        readCount: true, aiGenerated: true, sentAt: true, createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    })

    const broadcastMap = new Map(broadcasts.map((b) => [b.id, b]))
    const perfByBroadcast = new Map(perfRows.map((r) => [r.broadcastId, r]))

    const result = broadcasts.map((b) => {
      const perf = perfByBroadcast.get(b.id)
      return {
        id: b.id,
        name: b.name,
        message: b.message,
        status: b.status,
        aiGenerated: b.aiGenerated,
        abTestVariant: perf?.abTestVariant || null,
        recipientCount: b.recipientCount,
        sentCount: perf?.sentCount || b.sentCount,
        deliveredCount: perf?.deliveredCount || b.deliveredCount,
        failedCount: perf?.failedCount || 0,
        readCount: perf?.readCount || b.readCount,
        replyCount: perf?.replyCount || 0,
        conversionCount: perf?.conversionCount || 0,
        revenueAttributed: perf?.revenueAttributed || 0,
        costRupees: perf ? perf.costPaise / 100 : 0,
        sentAt: b.sentAt,
        createdAt: b.createdAt,
      }
    })

    return NextResponse.json({ broadcasts: result, total: result.length })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
