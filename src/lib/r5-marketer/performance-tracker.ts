// src/lib/r5-marketer/performance-tracker.ts
//
// R5 Marketer — Phase 1B: Performance Tracker.
//
// Tracks delivery, read, reply, and conversion metrics for each broadcast
// + computes the ROI (revenue attributed vs cost).

import { db } from "@/lib/db"

// ─── 4.1 trackBroadcastPerformance ───────────────────────────────────────────

export async function trackBroadcastPerformance(broadcastId: string): Promise<{
  sentCount: number
  deliveredCount: number
  failedCount: number
  readCount: number
  replyCount: number
  conversionCount: number
  revenueAttributed: number
} | null> {
  try {
    // Load the broadcast to get the tenantId
    const broadcast = await db.broadcast.findUnique({
      where: { id: broadcastId },
      select: { id: true, tenantId: true },
    })
    if (!broadcast) return null

    // Query BroadcastRecipient for delivery metrics
    const recipients = await db.broadcastRecipient.findMany({
      where: { broadcastId },
      select: { status: true, phone: true },
    })

    const sentCount = recipients.filter((r) => r.status === "sent" || r.status === "delivered" || r.status === "read").length
    const deliveredCount = recipients.filter((r) => r.status === "delivered" || r.status === "read").length
    const failedCount = recipients.filter((r) => r.status === "failed").length
    const readCount = recipients.filter((r) => r.status === "read").length

    // Query Message for replies (messages from broadcast recipients within 7 days).
    // Closed-loop fix: previously this query had NO recipient phone filter — it
    // counted ALL user messages from the tenant in the last 7 days (the comment
    // even said "may overcount"). Now we filter by `conversation.customerPhone`
    // to only count replies from actual broadcast recipients.
    const recipientPhones = recipients.map((r) => r.phone).filter(Boolean)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    let replyCount = 0
    if (recipientPhones.length > 0) {
      replyCount = await db.message.count({
        where: {
          conversation: {
            tenantId: broadcast.tenantId,
            customerPhone: { in: recipientPhones },
          },
          role: "user",
          createdAt: { gte: sevenDaysAgo },
        },
      }).catch(() => 0)
    }

    // Query OrderEvent for conversions (purchases from broadcast recipients within 7 days)
    let conversionCount = 0
    let revenueAttributed = 0
    try {
      const recentOrders = await db.orderEvent.findMany({
        where: {
          tenantId: broadcast.tenantId,
          createdAt: { gte: sevenDaysAgo },
          status: { not: "cancelled" },
        },
        select: { totalAmount: true, customerId: true },
      })
      // Check if the customer was a broadcast recipient
      const recipientCustomerIds = new Set(recipients.map((r) => r.customerId).filter(Boolean))
      for (const order of recentOrders) {
        if (order.customerId && recipientCustomerIds.has(order.customerId)) {
          conversionCount++
          revenueAttributed += order.totalAmount
        }
      }
    } catch {}

    // Update the R5CampaignPerformance row
    await db.r5CampaignPerformance.updateMany({
      where: { broadcastId },
      data: {
        sentCount,
        deliveredCount,
        failedCount,
        readCount,
        replyCount,
        conversionCount,
        revenueAttributed,
      },
    }).catch(() => {})

    return { sentCount, deliveredCount, failedCount, readCount, replyCount, conversionCount, revenueAttributed }
  } catch (err: any) {
    console.error("[r5-perf] trackBroadcastPerformance failed:", err?.message || err)
    return null
  }
}

// ─── 4.2 getBroadcastROI ──────────────────────────────────────────────────────

export async function getBroadcastROI(broadcastId: string): Promise<{
  revenue: number
  cost: number
  roi: number
  roiPercentage: number
} | null> {
  try {
    const perf = await db.r5CampaignPerformance.findFirst({
      where: { broadcastId },
    })
    if (!perf) return null

    const revenue = perf.revenueAttributed
    const cost = perf.costPaise / 100 // convert paise to rupees
    const roi = revenue - cost
    const roiPercentage = cost > 0 ? (roi / cost) * 100 : 0

    return { revenue, cost, roi, roiPercentage }
  } catch (err: any) {
    console.error("[r5-perf] getBroadcastROI failed:", err?.message || err)
    return null
  }
}

// ─── 4.3 trackAllActiveBroadcasts (called by the hourly cron) ────────────────

export async function trackAllActiveBroadcasts(tenantId: string): Promise<{ tracked: number }> {
  try {
    // Find all R5 broadcasts that were sent but don't have performance tracking yet
    const perfs = await db.r5CampaignPerformance.findMany({
      where: { tenantId, broadcastId: { not: null } },
      select: { broadcastId: true },
    })
    const trackedBroadcastIds = new Set(perfs.map((p) => p.broadcastId))

    const recentBroadcasts = await db.broadcast.findMany({
      where: {
        tenantId,
        status: "sent",
        sentAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    })

    let tracked = 0
    for (const broadcast of recentBroadcasts) {
      if (!trackedBroadcastIds.has(broadcast.id)) {
        // Create a performance row
        await db.r5CampaignPerformance.create({
          data: { tenantId, broadcastId: broadcast.id },
        }).catch(() => {})
      }
      // Update performance metrics
      await trackBroadcastPerformance(broadcast.id)
      tracked++
    }

    return { tracked }
  } catch (err: any) {
    console.error("[r5-perf] trackAllActiveBroadcasts failed:", err?.message || err)
    return { tracked: 0 }
  }
}
