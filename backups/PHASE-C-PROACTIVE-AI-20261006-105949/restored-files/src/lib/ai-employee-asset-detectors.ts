// ai-employee-asset-detectors.ts — Phase C: 3 event detectors that scan for
// patterns across ASSET + business data + fire events when thresholds are crossed.
//
// Called from the cron scheduler (see ai-employee-scheduler.ts modifications).
// Each detector returns the number of events fired (0 = none).
//
// Detectors:
//   1. detectInquirySpikes — hourly — fires asset.inquiry_spike when a product
//      gets >= 5 inquiries from >= 3 different consumers in 24h
//   2. detectUnderperformingPromos — every 6h — fires asset.promo_underperformed
//      when a promo's CTR < 1% after 24h
//   3. detectWinbackCandidates — daily at 8 AM — fires asset.winback_candidate
//      when a Gold/Platinum customer hasn't bought in 30+ days

import { db } from "./db"
import { eventBus } from "./ai-employee-event-bus"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface DetectorResult {
  fired: number
  details: any[]
}

// ─── Detector 1: detectInquirySpikes ─────────────────────────────────────────
// Scans AssetInquiry for the last 24h. If any product (by listing title match)
// gets >= 5 inquiries from >= 3 different consumers, fires asset.inquiry_spike.
//
// Called hourly from the scheduler.

export async function detectInquirySpikes(tenantId?: string): Promise<DetectorResult> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000) // last 24h
  const where: any = { createdAt: { gte: since } }
  if (tenantId) where.tenantId = tenantId

  // Fetch all inquiries in the last 24h with their listing info
  const inquiries = await db.assetInquiry.findMany({
    where,
    select: {
      id: true, tenantId: true, listingId: true, consumerId: true, createdAt: true,
    },
    take: 500, // safety cap
  })

  // Batch-fetch listing titles for grouping
  const listingIds = [...new Set(inquiries.map((i) => i.listingId).filter(Boolean))]
  const listings = listingIds.length > 0
    ? await db.assetListing.findMany({ where: { id: { in: listingIds } }, select: { id: true, title: true, category: true } })
    : []
  const listingMap = new Map(listings.map((l) => [l.id, l]))

  // Group by tenantId + listingId (a "spike" is per-business per-product)
  const groups = new Map<string, { tenantId: string; listingId: string; inquiries: any[]; consumerIds: Set<string> }>()
  for (const inq of inquiries) {
    const key = `${inq.tenantId}:${inq.listingId}`
    if (!groups.has(key)) {
      groups.set(key, { tenantId: inq.tenantId, listingId: inq.listingId, inquiries: [], consumerIds: new Set() })
    }
    const group = groups.get(key)!
    group.inquiries.push(inq)
    if (inq.consumerId) group.consumerIds.add(inq.consumerId)
  }

  // Check each group for spike conditions
  const spikes: any[] = []
  for (const [key, group] of groups) {
    const inquiryCount = group.inquiries.length
    const distinctConsumers = group.consumerIds.size
    // Spike threshold: >= 5 inquiries AND >= 3 distinct consumers
    if (inquiryCount >= 5 && distinctConsumers >= 3) {
      const listing = listingMap.get(group.listingId)
      const spikeData = {
        tenantId: group.tenantId,
        listingId: group.listingId,
        productName: listing?.title || "Unknown product",
        category: listing?.category || "Unknown",
        inquiryCount,
        distinctConsumers,
        sampleInquiryIds: group.inquiries.slice(0, 3).map((i) => i.id),
      }
      // Fire the event
      await eventBus.emit("asset.inquiry_spike", {
        tenantId: group.tenantId,
        roleId: "R4_marketing_manager",
        data: spikeData,
      })
      spikes.push(spikeData)
    }
  }

  if (spikes.length > 0) {
    console.log(`[detectors] detectInquirySpikes: ${spikes.length} spike(s) fired`)
  }
  return { fired: spikes.length, details: spikes }
}

// ─── Detector 2: detectUnderperformingPromos ────────────────────────────────
// Scans AssetPromotion with status="sent" + sentAt < 24h ago. If CTR < 1%
// (clickCount / sendCount < 0.01), fires asset.promo_underperformed.
//
// Called every 6h from the scheduler.

export async function detectUnderperformingPromos(tenantId?: string): Promise<DetectorResult> {
  const now = new Date()
  const sentBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000) // at least 24h ago
  const sentAfter = new Date(now.getTime() - 48 * 60 * 60 * 1000) // but not more than 48h ago

  const where: any = {
    status: "sent",
    sentAt: { gte: sentAfter, lte: sentBefore },
  }
  if (tenantId) where.tenantId = tenantId

  const promotions = await db.assetPromotion.findMany({
    where,
    select: {
      id: true, tenantId: true, title: true, audienceType: true, sentAt: true,
      _count: { select: { sends: true, clicks: true } },
    },
    take: 100, // safety cap
  })

  const underperforming: any[] = []
  for (const promo of promotions) {
    const sendCount = promo._count?.sends || 0
    const clickCount = promo._count?.clicks || 0
    const ctr = sendCount > 0 ? clickCount / sendCount : 0
    // Underperforming threshold: CTR < 1%
    if (ctr < 0.01 && sendCount > 0) {
      const promoData = {
        promotionId: promo.id,
        tenantId: promo.tenantId,
        title: promo.title,
        sendCount,
        clickCount,
        ctr: Math.round(ctr * 10000) / 10000, // 4 decimal places
        audienceType: promo.audienceType,
        sentAt: promo.sentAt,
      }
      // Fire the event
      await eventBus.emit("asset.promo_underperformed", {
        tenantId: promo.tenantId,
        roleId: "R4_marketing_manager",
        data: promoData,
      })
      underperforming.push(promoData)
    }
  }

  if (underperforming.length > 0) {
    console.log(`[detectors] detectUnderperformingPromos: ${underperforming.length} underperforming promo(s) detected`)
  }
  return { fired: underperforming.length, details: underperforming }
}

// ─── Detector 3: detectWinbackCandidates ─────────────────────────────────────
// Scans ElecLoyaltyCard for Gold/Platinum customers whose lastActivityAt
// < NOW() - 30 days. Fires asset.winback_candidate.
//
// Called daily at 8 AM from the scheduler (BEFORE R7 PA ticks so the pending
// proposals are ready for the daily briefing).

export async function detectWinbackCandidates(tenantId?: string): Promise<DetectorResult> {
  const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) // 30 days ago

  const where: any = {
    tier: { in: ["Gold", "Platinum", "gold", "platinum"] },
    lastActivityAt: { lt: cutoff },
  }
  if (tenantId) where.tenantId = tenantId

  // Scan ElecLoyaltyCard (electronics vertical — most common for ASSET)
  const cards = await db.elecLoyaltyCard.findMany({
    where,
    take: 200, // safety cap
    select: {
      id: true, tenantId: true, customerPhone: true, customerName: true,
      tier: true, lifetimeValue: true, lastActivityAt: true,
    },
  })

  const candidates: any[] = []
  for (const card of cards) {
    const daysSince = card.lastActivityAt
      ? Math.floor((Date.now() - card.lastActivityAt.getTime()) / (24 * 60 * 60 * 1000))
      : 30
    const candidateData = {
      tenantId: card.tenantId,
      customerPhone: card.customerPhone,
      customerName: card.customerName || "Customer",
      tier: card.tier,
      lifetimeValue: card.lifetimeValue,
      lastActivityAt: card.lastActivityAt,
      daysSinceLastPurchase: daysSince,
      loyaltyCardId: card.id,
    }
    // Fire the event
    await eventBus.emit("asset.winback_candidate", {
      tenantId: card.tenantId,
      roleId: "R2_sales_associate",
      data: candidateData,
    })
    candidates.push(candidateData)
  }

  if (candidates.length > 0) {
    console.log(`[detectors] detectWinbackCandidates: ${candidates.length} win-back candidate(s) detected`)
  }
  return { fired: candidates.length, details: candidates }
}
