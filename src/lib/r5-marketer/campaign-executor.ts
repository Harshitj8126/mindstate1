// src/lib/r5-marketer/campaign-executor.ts
//
// R5 Marketer — Phase 2: Campaign Execution Flow.
//
// When the owner approves a campaign proposal, this module:
//   1. Creates the CampaignSequence via campaign-engine.ts
//   2. Finds the target audience (by segment membership or criteria)
//   3. Enrolls each customer via campaign-engine.ts
//   4. Updates the proposal status to "executed"
//   5. Creates an R5CampaignPerformance row
//
// Also includes pauseActiveCampaigns (called on sentiment decline events).

import { db } from "@/lib/db"
import { createCampaignSequence, enrollCustomer, type CampaignStep } from "../campaign-engine"

// ─── 2.1 executeApprovedCampaign ─────────────────────────────────────────────

export async function executeApprovedCampaign(
  tenantId: string,
  proposalId: string,
): Promise<{ campaignSequenceId?: string; enrolledCount?: number; error?: string }> {
  try {
    // 1. Load the proposal
    const proposal = await db.aiActionProposal.findFirst({
      where: { id: proposalId, tenantId, roleId: "R5" },
    })
    if (!proposal) return { error: "Proposal not found" }
    if (proposal.status !== "approved" && proposal.status !== "pending") {
      return { error: `Proposal already ${proposal.status}` }
    }

    // Parse actionData
    const actionData = JSON.parse(proposal.actionData || "{}")

    // 2. Create the campaign sequence
    const steps: CampaignStep[] = (actionData.steps || []).map((s: any) => ({
      stepNumber: s.stepNumber,
      delayHours: s.delayHours,
      messageTemplate: s.messageTemplate,
      channel: s.channel || "whatsapp",
      condition: s.condition,
    }))

    const campaign = await createCampaignSequence(tenantId, {
      name: actionData.campaignName || proposal.title,
      description: proposal.description,
      steps,
      status: "active",
    })

    // 3. Find the target audience
    const audienceType = actionData.audienceType || "all"
    let audienceFilter = actionData.audienceFilter || {}

    let customers: Array<{ id: string | null; phone: string | null; name: string | null }> = []

    if (audienceType === "segment") {
      // Find customers by segment membership
      const segmentName = audienceFilter.segmentName || audienceFilter.segment
      if (segmentName) {
        const segment = await db.segment.findFirst({
          where: { tenantId, name: segmentName },
          select: { id: true },
        })
        if (segment) {
          const memberships = await db.segmentMembership.findMany({
            where: { segmentId: segment.id, removedAt: null },
            select: { customerId: true, customerPhone: true },
            take: 500,
          })
          // Look up names
          for (const m of memberships) {
            let name: string | null = null
            if (m.customerId) {
              const customer = await db.customer.findUnique({ where: { id: m.customerId }, select: { name: true } }).catch(() => null)
              name = customer?.name || null
            }
            customers.push({ id: m.customerId, phone: m.customerPhone, name })
          }
        }
      }
    } else if (audienceType === "all") {
      // All opted-in customers
      const allCustomers = await db.customer.findMany({
        where: { tenantId, isOptedIn: true, phone: { not: "" } },
        select: { id: true, name: true, phone: true },
        take: 500,
      }).catch(() => [])
      customers = allCustomers.map((c) => ({ id: c.id, phone: c.phone, name: c.name }))
    }

    // 4. Enroll each customer
    let enrolledCount = 0
    for (const c of customers) {
      if (!c.phone) continue
      try {
        await enrollCustomer(tenantId, {
          campaignSequenceId: campaign.id,
          customerId: c.id || null,
          customerPhone: c.phone,
          customerName: c.name || undefined,
        })
        enrolledCount++
      } catch {}
    }

    // 5. Update the proposal
    await db.aiActionProposal.update({
      where: { id: proposalId },
      data: {
        status: "executed",
        executedAt: new Date(),
        executionResultJson: JSON.stringify({
          campaignSequenceId: campaign.id,
          enrolledCount,
        }),
      },
    })

    // 6. Create R5CampaignPerformance row
    await db.r5CampaignPerformance.create({
      data: {
        tenantId,
        campaignSequenceId: campaign.id,
        proposalId,
        costPaise: Math.round(enrolledCount * 0.42 * 100),
      },
    })

    // 7. Update R5MarketingPreferences.lastCampaignAt
    await db.r5MarketingPreferences.upsert({
      where: { tenantId },
      create: { tenantId, lastCampaignAt: new Date() },
      update: { lastCampaignAt: new Date() },
    }).catch(() => {})

    return { campaignSequenceId: campaign.id, enrolledCount }
  } catch (err: any) {
    console.error("[r5-campaign-exec] executeApprovedCampaign failed:", err?.message || err)
    return { error: String(err?.message || err).slice(0, 200) }
  }
}

// ─── 2.2 pauseActiveCampaigns ────────────────────────────────────────────────

export async function pauseActiveCampaigns(tenantId: string): Promise<{ paused: number }> {
  try {
    const result = await db.campaignSequence.updateMany({
      where: { tenantId, status: "active" },
      data: { status: "paused" },
    })
    return { paused: result.count }
  } catch (err: any) {
    console.error("[r5-campaign-exec] pauseActiveCampaigns failed:", err?.message || err)
    return { paused: 0 }
  }
}

// ─── 2.3 Campaign performance tracking ───────────────────────────────────────

export async function trackCampaignPerformance(campaignSequenceId: string): Promise<{
  totalEnrolled: number
  sentCount: number
  readCount: number
  replyCount: number
  conversionCount: number
  revenueAttributed: number
} | null> {
  try {
    // Load the campaign + enrollments
    const campaign = await db.campaignSequence.findUnique({
      where: { id: campaignSequenceId },
      select: { id: true, tenantId: true },
    })
    if (!campaign) return null

    const enrollments = await db.campaignEnrollment.findMany({
      where: { campaignSequenceId },
      select: { customerId: true, customerPhone: true, status: true, currentStep: true },
    })

    const totalEnrolled = enrollments.length
    const activeCount = enrollments.filter((e) => e.status === "active").length
    const completedCount = enrollments.filter((e) => e.status === "completed").length

    // Query messages for reply metrics.
    // Closed-loop fix: previously this query had NO recipient phone filter — it
    // counted ALL user messages from the tenant in the last 7 days + used the
    // SAME count for both readCount + replyCount (duplicated + overcounted).
    // Now we:
    //   - Filter replies by enrolled customer phones (only count messages
    //     FROM campaign recipients).
    //   - Set readCount to 0 (campaigns use campaign-engine, not broadcast-service,
    //     so there are no BroadcastRecipient rows with read receipts. WhatsApp
    //     read receipts aren't reliably tracked for multi-step campaigns.)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const enrolledPhones = enrollments.map((e) => e.customerPhone).filter(Boolean) as string[]
    let replyCount = 0
    if (enrolledPhones.length > 0) {
      replyCount = await db.message.count({
        where: {
          conversation: {
            tenantId: campaign.tenantId,
            customerPhone: { in: enrolledPhones },
          },
          role: "user",
          createdAt: { gte: sevenDaysAgo },
        },
      }).catch(() => 0)
    }
    const readCount = 0 // no read-receipt tracking for multi-step campaigns

    // Query OrderEvent for conversions
    let conversionCount = 0
    let revenueAttributed = 0
    const customerIds = new Set(enrollments.map((e) => e.customerId).filter(Boolean))
    if (customerIds.size > 0) {
      const recentOrders = await db.orderEvent.findMany({
        where: {
          tenantId: campaign.tenantId,
          createdAt: { gte: sevenDaysAgo },
          status: { not: "cancelled" },
          customerId: { in: Array.from(customerIds) },
        },
        select: { totalAmount: true },
      }).catch(() => [])
      conversionCount = recentOrders.length
      revenueAttributed = recentOrders.reduce((s, o) => s + o.totalAmount, 0)
    }

    // Update the R5CampaignPerformance row
    await db.r5CampaignPerformance.updateMany({
      where: { campaignSequenceId },
      data: {
        sentCount: totalEnrolled,
        readCount,
        replyCount,
        conversionCount,
        revenueAttributed,
      },
    }).catch(() => {})

    return { totalEnrolled, sentCount: totalEnrolled, readCount, replyCount, conversionCount, revenueAttributed }
  } catch (err: any) {
    console.error("[r5-campaign-exec] trackCampaignPerformance failed:", err?.message || err)
    return null
  }
}

// ─── 2.4 getCampaignROI ────────────────────────────────────────────────────────

export async function getCampaignROI(campaignSequenceId: string): Promise<{
  revenue: number
  cost: number
  roi: number
  roiPercentage: number
} | null> {
  try {
    const perf = await db.r5CampaignPerformance.findFirst({
      where: { campaignSequenceId },
    })
    if (!perf) return null

    const revenue = perf.revenueAttributed
    const cost = perf.costPaise / 100
    const roi = revenue - cost
    const roiPercentage = cost > 0 ? (roi / cost) * 100 : 0
    return { revenue, cost, roi, roiPercentage }
  } catch {
    return null
  }
}
