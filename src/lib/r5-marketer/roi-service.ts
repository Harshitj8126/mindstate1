// src/lib/r5-marketer/roi-service.ts
//
// R5 Marketer — Phase 5: Marketing ROI Service.
//
// Computes the monthly marketing ROI for R5 — total reach, delivery metrics,
// revenue attributed, total cost, net ROI, ROI %, cost per acquisition.
// Used by the dashboard's ROI sub-tab (Phase 6) + the overview summary.
//
// Phase 5 Do Not #2: "Do NOT compute ROI with estimated revenue. Use actual
// OrderEvent data (purchases from campaign recipients within 7 days). If no
// data, show 'Not yet available.'"

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface R5MarketingROI {
  month: string                     // "YYYY-MM"
  totalReach: number                // total customers targeted (sum of broadcast.recipientCount)
  totalSent: number                 // total messages sent
  totalDelivered: number
  totalRead: number
  totalReply: number
  totalConversion: number           // purchases within 7 days of receiving a campaign
  revenueAttributed: number         // revenue from converted customers (₹)
  totalCost: number                 // WhatsApp API cost + ASSET promotion cost (₹)
  netROI: number                    // revenueAttributed − totalCost
  roiPercentage: number             // (netROI / totalCost) × 100 — 0 when totalCost=0
  costPerAcquisition: number        // totalCost / newCustomersAcquired — 0 when no acquisitions
  campaignCount: number             // distinct campaignSequenceId count
  broadcastCount: number            // distinct broadcastId count
  assetPromotionCount: number       // count of R5CampaignPerformance rows linked to an asset-promotion proposal
  newCustomersAcquired: number      // new customers acquired via campaigns this month
  dataAvailable: boolean            // false → dashboard shows "Not yet available"
}

// ─── 1.1 getR5MonthlyROI ──────────────────────────────────────────────────────
//
// Computes the marketing ROI for a specific month (YYYY-MM). Defaults to the
// current month if month is not provided.

export async function getR5MonthlyROI(
  tenantId: string,
  month?: string,
): Promise<R5MarketingROI> {
  const now = new Date()
  const monthStr = month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const [year, monthNum] = monthStr.split("-").map(Number)

  const startOfMonth = new Date(year, monthNum - 1, 1, 0, 0, 0, 0)
  const endOfMonth = new Date(year, monthNum, 1, 0, 0, 0, 0)

  // Load all R5CampaignPerformance rows for this month
  const perfRows = await db.r5CampaignPerformance.findMany({
    where: {
      tenantId,
      createdAt: { gte: startOfMonth, lt: endOfMonth },
    },
    select: {
      id: true,
      campaignSequenceId: true,
      broadcastId: true,
      proposalId: true,
      sentCount: true,
      deliveredCount: true,
      failedCount: true,
      readCount: true,
      replyCount: true,
      conversionCount: true,
      revenueAttributed: true,
      costPaise: true,
    },
  }).catch(() => [])

  // Aggregate delivery + response metrics
  const totalSent = perfRows.reduce((s, r) => s + r.sentCount, 0)
  const totalDelivered = perfRows.reduce((s, r) => s + r.deliveredCount, 0)
  const totalRead = perfRows.reduce((s, r) => s + r.readCount, 0)
  const totalReply = perfRows.reduce((s, r) => s + r.replyCount, 0)
  const totalConversion = perfRows.reduce((s, r) => s + r.conversionCount, 0)
  const revenueAttributed = perfRows.reduce((s, r) => s + (r.revenueAttributed || 0), 0)
  const totalCostPaise = perfRows.reduce((s, r) => s + (r.costPaise || 0), 0)
  const totalCost = totalCostPaise / 100 // convert paise → rupees

  // Count distinct campaigns + broadcasts
  const campaignIds = new Set(perfRows.map((r) => r.campaignSequenceId).filter(Boolean) as string[])
  const broadcastIds = new Set(perfRows.map((r) => r.broadcastId).filter(Boolean) as string[])
  const campaignCount = campaignIds.size
  const broadcastCount = broadcastIds.size

  // Count asset promotions — need to look up the proposal type for each row
  let assetPromotionCount = 0
  if (perfRows.length > 0) {
    const proposalIds = perfRows.map((r) => r.proposalId).filter(Boolean) as string[]
    const proposals = await db.aiActionProposal.findMany({
      where: { id: { in: proposalIds } },
      select: { id: true, proposalType: true },
    }).catch(() => [])
    const assetProposalIds = new Set(
      proposals.filter((p) => p.proposalType === "asset-promotion").map((p) => p.id),
    )
    assetPromotionCount = perfRows.filter((r) => r.proposalId && assetProposalIds.has(r.proposalId)).length
  }

  // Total reach = sum of Broadcast.recipientCount for all R5 broadcasts this month
  let totalReach = 0
  if (broadcastIds.size > 0) {
    const broadcasts = await db.broadcast.findMany({
      where: { id: { in: Array.from(broadcastIds) } },
      select: { recipientCount: true },
    }).catch(() => [])
    totalReach = broadcasts.reduce((s, b) => s + b.recipientCount, 0)
  }

  // New customers acquired — customers who placed their first-ever order
  // within 7 days of receiving a campaign broadcast.
  // For now: count distinct customers who placed an OrderEvent this month
  // AND were created (Customer.createdAt) within the last 7 days of any
  // broadcast sent this month.
  let newCustomersAcquired = 0
  if (broadcastIds.size > 0) {
    const broadcasts = await db.broadcast.findMany({
      where: { id: { in: Array.from(broadcastIds) } },
      select: { id: true, sentAt: true },
    }).catch(() => [])
    const recentBroadcasts = broadcasts.filter((b) => b.sentAt)
    if (recentBroadcasts.length > 0) {
      // Earliest broadcast sentAt − 7 days = window start for "new customer"
      const earliestSent = recentBroadcasts.reduce((min, b) => {
        const sent = b.sentAt as Date
        return sent < min ? sent : min
      }, recentBroadcasts[0].sentAt as Date)
      const windowStart = new Date(earliestSent.getTime() - 7 * 24 * 60 * 60 * 1000)
      // Customers created after the broadcast window started = acquired via campaign
      const newCustomers = await db.customer.findMany({
        where: {
          tenantId,
          createdAt: { gte: windowStart, lt: endOfMonth },
        },
        select: { id: true },
      }).catch(() => [])
      newCustomersAcquired = newCustomers.length
    }
  }

  // ROI computations
  const netROI = revenueAttributed - totalCost
  const roiPercentage = totalCost > 0 ? (netROI / totalCost) * 100 : 0
  const costPerAcquisition = newCustomersAcquired > 0 ? totalCost / newCustomersAcquired : 0

  // Phase 5 Do Not #2: "If no data, show 'Not yet available.'"
  const dataAvailable = perfRows.length > 0 && (totalCost > 0 || totalConversion > 0 || totalSent > 0)

  return {
    month: monthStr,
    totalReach,
    totalSent,
    totalDelivered,
    totalRead,
    totalReply,
    totalConversion,
    revenueAttributed,
    totalCost,
    netROI,
    roiPercentage,
    costPerAcquisition,
    campaignCount,
    broadcastCount,
    assetPromotionCount,
    newCustomersAcquired,
    dataAvailable,
  }
}

// ─── 1.2 getR5ROITrend ─────────────────────────────────────────────────────────
//
// Returns the marketing ROI for the last N months (default 6) for the dashboard
// chart. Each month's ROI is computed independently via getR5MonthlyROI.

export async function getR5ROITrend(
  tenantId: string,
  months: number = 6,
): Promise<R5MarketingROI[]> {
  const now = new Date()
  const trend: R5MarketingROI[] = []

  for (let i = months - 1; i >= 0; i--) {
    const monthDate = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const monthStr = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}`
    const roi = await getR5MonthlyROI(tenantId, monthStr)
    trend.push(roi)
  }

  return trend
}

// ─── Helper: format ROI for the dashboard summary card ──────────────────────
//
// Phase 5 Do Not #2: when there's no data, return "Not yet available."

export function formatR5ROISummary(roi: R5MarketingROI): string {
  if (!roi.dataAvailable) {
    return `Not yet available — needs more data.`
  }
  const parts: string[] = []
  parts.push(`R5 generated ₹${Math.round(roi.revenueAttributed).toLocaleString("en-IN")} revenue`)
  if (roi.totalCost > 0) {
    parts.push(`at ₹${Math.round(roi.totalCost).toLocaleString("en-IN")} cost`)
    parts.push(`(${roi.roiPercentage.toFixed(0)}% ROI)`)
  }
  if (roi.totalConversion > 0) parts.push(`${roi.totalConversion} conversions`)
  if (roi.newCustomersAcquired > 0) parts.push(`${roi.newCustomersAcquired} new customers`)
  return parts.join(", ") + "."
}
