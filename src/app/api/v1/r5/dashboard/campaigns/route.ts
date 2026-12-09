import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r5/dashboard/campaigns — paginated R5 campaigns with performance

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const url = new URL(req.url)
    const limit = Math.min(parseInt(url.searchParams.get("limit") || "20"), 100)
    const offset = parseInt(url.searchParams.get("offset") || "0")

    // Reuse the same query as /api/v1/r5/campaigns but paginated
    const perfRows = await db.r5CampaignPerformance.findMany({
      where: { tenantId: ctx.tenantId, campaignSequenceId: { not: null } },
      select: {
        campaignSequenceId: true, proposalId: true,
        sentCount: true, deliveredCount: true, replyCount: true,
        conversionCount: true, revenueAttributed: true, costPaise: true,
      },
    })

    const campaignIds = Array.from(new Set(perfRows.map((r) => r.campaignSequenceId).filter(Boolean) as string[]))
    const campaigns = await db.campaignSequence.findMany({
      where: { tenantId: ctx.tenantId, id: { in: campaignIds } },
      select: { id: true, name: true, description: true, status: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    })

    const proposalIds = perfRows.map((r) => r.proposalId).filter(Boolean) as string[]
    const proposals = proposalIds.length > 0
      ? await db.aiActionProposal.findMany({
          where: { id: { in: proposalIds } },
          select: { id: true, title: true, status: true },
        })
      : []
    const proposalMap = new Map(proposals.map((p) => [p.id, p]))

    const enrollmentCounts = await db.campaignEnrollment.groupBy({
      by: ["campaignSequenceId"],
      where: { tenantId: ctx.tenantId, campaignSequenceId: { in: campaignIds } },
      _count: { id: true },
    })
    const enrollmentMap = new Map(enrollmentCounts.map((e) => [e.campaignSequenceId, e._count.id]))

    const perfByCampaign = new Map<string, typeof perfRows[number]>()
    for (const r of perfRows) {
      if (!r.campaignSequenceId) continue
      const existing = perfByCampaign.get(r.campaignSequenceId)
      if (!existing || (r.sentCount > existing.sentCount)) {
        perfByCampaign.set(r.campaignSequenceId, r)
      }
    }

    const result = campaigns.map((c) => {
      const perf = perfByCampaign.get(c.id)
      const proposal = perf?.proposalId ? proposalMap.get(perf.proposalId) : null
      return {
        id: c.id, name: c.name, description: c.description, status: c.status,
        proposalTitle: proposal?.title || null, proposalStatus: proposal?.status || null,
        enrolledCount: enrollmentMap.get(c.id) || 0,
        sentCount: perf?.sentCount || 0,
        deliveredCount: perf?.deliveredCount || 0,
        replyCount: perf?.replyCount || 0,
        conversionCount: perf?.conversionCount || 0,
        revenueAttributed: perf?.revenueAttributed || 0,
        costRupees: perf ? perf.costPaise / 100 : 0,
        createdAt: c.createdAt, updatedAt: c.updatedAt,
      }
    })

    return NextResponse.json({ campaigns: result, total: campaignIds.length, limit, offset })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
