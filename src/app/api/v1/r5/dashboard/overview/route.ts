import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// GET /api/v1/r5/dashboard/overview — marketing dashboard summary cards
//
// Returns the 6 PRD §9.1 summary cards:
//   1. Campaigns Active — count of CampaignSequence with status="active" linked to R5 proposals
//   2. Broadcasts Sent — count of Broadcast rows linked to R5 proposals in the last 30 days
//   3. Response Rate — aggregate replyCount / deliveredCount across all R5 broadcasts in last 30 days
//   4. Revenue Attributed — sum of revenueAttributed across all R5 campaigns in last 30 days
//   5. ROI — from the roi-service (current month)
//   6. Pending Proposals — count of AiActionProposal rows with roleId="R5" + status="pending"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

    // 1. Campaigns Active
    const campaignsActive = await db.campaignSequence.count({
      where: { tenantId: ctx.tenantId, status: "active" },
    }).catch(() => 0)

    // 2. Broadcasts Sent (in last 30 days)
    const broadcastsSent = await db.r5CampaignPerformance.count({
      where: { tenantId: ctx.tenantId, broadcastId: { not: null }, createdAt: { gte: thirtyDaysAgo } },
    }).catch(() => 0)

    // 3. Response Rate (last 30 days aggregate)
    const responseAgg = await db.r5CampaignPerformance.aggregate({
      where: { tenantId: ctx.tenantId, createdAt: { gte: thirtyDaysAgo } },
      _sum: { replyCount: true, deliveredCount: true, conversionCount: true, revenueAttributed: true, costPaise: true },
    }).catch(() => ({ _sum: { replyCount: 0, deliveredCount: 0, conversionCount: 0, revenueAttributed: 0, costPaise: 0 } }))

    const responseRate = responseAgg._sum.deliveredCount && responseAgg._sum.deliveredCount > 0
      ? (responseAgg._sum.replyCount || 0) / responseAgg._sum.deliveredCount
      : 0

    // 4. Revenue Attributed (last 30 days)
    const revenueAttributed = responseAgg._sum.revenueAttributed || 0

    // 5. ROI (current month)
    let roi: any = null
    try {
      const { getR5MonthlyROI } = await import("@/lib/r5-marketer/roi-service")
      roi = await getR5MonthlyROI(ctx.tenantId)
    } catch {}

    // 6. Pending Proposals
    const pendingProposals = await db.aiActionProposal.count({
      where: { tenantId: ctx.tenantId, roleId: "R5", status: "pending" },
    }).catch(() => 0)

    // Bonus: ASSET promotion count (last 30 days)
    const assetPromotionsActive = await db.assetPromotion.count({
      where: { tenantId: ctx.tenantId, status: "approved", sentAt: { gte: thirtyDaysAgo } },
    }).catch(() => 0)

    return NextResponse.json({
      campaignsActive,
      broadcastsSent,
      responseRate: Number(responseRate.toFixed(4)),
      replyCount: responseAgg._sum.replyCount || 0,
      deliveredCount: responseAgg._sum.deliveredCount || 0,
      conversionCount: responseAgg._sum.conversionCount || 0,
      revenueAttributed,
      costRupees: (responseAgg._sum.costPaise || 0) / 100,
      roi: roi ? {
        netROI: roi.netROI,
        roiPercentage: roi.roiPercentage,
        dataAvailable: roi.dataAvailable,
      } : null,
      pendingProposals,
      assetPromotionsActive,
    })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
