import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r5/campaigns/[id]/performance — get a campaign's performance metrics

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const perf = await db.r5CampaignPerformance.findFirst({
      where: { tenantId: ctx.tenantId, campaignSequenceId: params.id },
    })
    if (!perf) return NextResponse.json({ error: "Campaign performance not found" }, { status: 404 })

    const enrollments = await db.campaignEnrollment.count({
      where: { tenantId: ctx.tenantId, campaignSequenceId: params.id },
    }).catch(() => 0)

    return NextResponse.json({
      campaignSequenceId: perf.campaignSequenceId,
      proposalId: perf.proposalId,
      enrolledCount: enrollments,
      sentCount: perf.sentCount,
      deliveredCount: perf.deliveredCount,
      failedCount: perf.failedCount,
      readCount: perf.readCount,
      replyCount: perf.replyCount,
      conversionCount: perf.conversionCount,
      revenueAttributed: perf.revenueAttributed,
      costRupees: perf.costPaise / 100,
      roi: perf.revenueAttributed - (perf.costPaise / 100),
      roiPercentage: perf.costPaise > 0
        ? ((perf.revenueAttributed - (perf.costPaise / 100)) / (perf.costPaise / 100)) * 100
        : 0,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
